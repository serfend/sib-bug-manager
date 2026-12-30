package main

import (
	"archive/tar"
	"archive/zip"
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net"
	"os"
	"strconv"
	"time"

	"golang.org/x/crypto/ssh"
)

const unit = `[Unit]
Description=SibTrack TURN relay
After=network-online.target
Wants=network-online.target

[Service]
ExecStart=/opt/sibtrack-turn/sibtrack-turn
DynamicUser=yes
LoadCredential=turn.json:/opt/sibtrack-turn/turn.json
Restart=on-failure
RestartSec=5
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes

[Install]
WantedBy=multi-user.target
`

const commonNotes = `SibTrack TURN Agent

Keep this archive and turn.json private. Extract all files on the target host.
Allow the configured port for UDP and TCP, and 49160-49259 for UDP.
Start the relay and keep it running. After READY, verify and activate it in
System Settings > Remote Relay. Remove extra copies of the archive.

`
const linuxNotes = `Run in the foreground:
chmod 700 sibtrack-turn
chmod 600 turn.json
./sibtrack-turn

Alternatively, install as a systemd service on a dedicated host.
These commands replace the existing SibTrack TURN configuration:
sudo install -d -m 0755 /opt/sibtrack-turn
sudo install -m 0755 sibtrack-turn /opt/sibtrack-turn/
sudo install -m 0600 turn.json /opt/sibtrack-turn/
sudo install -m 0644 sibtrack-turn.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable sibtrack-turn.service
sudo systemctl restart sibtrack-turn.service
`

// No remote command or file name comes from the request. Only a fixed archive
// is streamed over the authenticated SSH session.
const install = `set -eu
umask 077
command -v systemctl >/dev/null
test ! -L /opt/sibtrack-turn
install -d -m 0755 /opt/sibtrack-turn
d=$(mktemp -d /opt/sibtrack-turn/.install.XXXXXXXX)
cleanup(){ rm -f "$d/sibtrack-turn" "$d/turn.json" "$d/sibtrack-turn.service"; rmdir "$d"; }
trap cleanup EXIT
tar -xf - -C "$d"
"$d/sibtrack-turn" check
chmod 755 "$d/sibtrack-turn"
mv "$d/sibtrack-turn" /opt/sibtrack-turn/sibtrack-turn
mv "$d/turn.json" /opt/sibtrack-turn/turn.json
install -m 0644 "$d/sibtrack-turn.service" /etc/systemd/system/sibtrack-turn.service
systemctl daemon-reload
systemctl enable sibtrack-turn.service
systemctl restart sibtrack-turn.service
`

type deployment struct {
	Config                            Config
	Host                              string
	SSHPort                           int
	Login, Password, Key, Fingerprint string
}

func distribute(mode string) error {
	reader := bufio.NewReader(os.Stdin)
	line, err := reader.ReadBytes('\n')
	var job deployment
	if err != nil || json.Unmarshal(line, &job) != nil || !job.Config.valid() {
		return denied
	}
	binary, err := io.ReadAll(io.LimitReader(reader, 32<<20))
	if err != nil {
		return denied
	}
	if mode == "package" {
		name := "sibtrack-turn"
		files := map[string][]byte{}
		if bytes.HasPrefix(binary, []byte("MZ")) {
			name += ".exe"
			files["README.txt"] = []byte(commonNotes + "Windows: run sibtrack-turn.exe and keep its console open.\n")
		} else {
			files["sibtrack-turn.service"] = []byte(unit)
			files["README.txt"] = []byte(commonNotes + linuxNotes)
		}
		files[name] = binary
		files["turn.json"], _ = json.MarshalIndent(job.Config, "", "  ")
		z := zip.NewWriter(os.Stdout)
		for file, content := range files {
			header := &zip.FileHeader{Name: file, Method: zip.Deflate}
			if file == name {
				header.SetMode(0700)
			} else {
				header.SetMode(0600)
			}
			w, err := z.CreateHeader(header)
			if err != nil {
				return err
			}
			if _, err = w.Write(content); err != nil {
				return err
			}
		}
		return z.Close()
	}
	if !bytes.HasPrefix(binary, []byte("\x7fELF")) {
		return denied
	}
	return deploy(job, binary)
}

func deploy(job deployment, binary []byte) error {
	method := ssh.Password(job.Password)
	if job.Key != "" {
		key, err := ssh.ParsePrivateKey([]byte(job.Key))
		if err != nil {
			return errors.New("INVALID_KEY")
		}
		method = ssh.PublicKeys(key)
	}
	matched := false
	addr := net.JoinHostPort(job.Host, strconv.Itoa(job.SSHPort))
	socket, err := net.DialTimeout("tcp", addr, 8*time.Second)
	if err != nil {
		return errors.New("SSH_UNREACHABLE")
	}
	defer socket.Close()
	_ = socket.SetDeadline(time.Now().Add(75 * time.Second))
	conn, chans, reqs, err := ssh.NewClientConn(socket, addr, &ssh.ClientConfig{
		User: job.Login, Auth: []ssh.AuthMethod{method},
		HostKeyAlgorithms: []string{ssh.KeyAlgoED25519, ssh.KeyAlgoECDSA256, ssh.KeyAlgoECDSA384, ssh.KeyAlgoECDSA521, ssh.KeyAlgoRSASHA512, ssh.KeyAlgoRSASHA256},
		HostKeyCallback: func(_ string, _ net.Addr, key ssh.PublicKey) error {
			matched = ssh.FingerprintSHA256(key) == job.Fingerprint
			if !matched {
				return denied
			}
			return nil
		},
	})
	if !matched {
		return errors.New("HOST_KEY")
	}
	if err != nil {
		return errors.New("SSH_AUTH")
	}
	client := ssh.NewClient(conn, chans, reqs)
	defer client.Close()
	session, err := client.NewSession()
	if err != nil {
		return errors.New("SSH_SESSION")
	}
	defer session.Close()
	config, _ := json.Marshal(job.Config)
	var archive bytes.Buffer
	tarball := tar.NewWriter(&archive)
	for name, content := range map[string][]byte{"sibtrack-turn": binary, "turn.json": config, "sibtrack-turn.service": []byte(unit)} {
		mode := int64(0600)
		if name == "sibtrack-turn" {
			mode = 0700
		}
		if err = tarball.WriteHeader(&tar.Header{Name: name, Size: int64(len(content)), Mode: mode}); err != nil {
			return err
		}
		if _, err = tarball.Write(content); err != nil {
			return err
		}
	}
	if err = tarball.Close(); err != nil {
		return err
	}
	session.Stdin = &archive
	command := "sh -c '" + install + "'"
	if job.Login != "root" {
		command = "sudo -n " + command
	}
	if err = session.Run(command); err != nil {
		return errors.New("INSTALL")
	}
	return nil
}
