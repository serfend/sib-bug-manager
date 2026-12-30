package main

import (
	"archive/tar"
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/json"
	"io"
	"net"
	"strings"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"
)

func TestPeerPolicy(t *testing.T) {
	relay := net.ParseIP("10.2.3.4")
	for _, ip := range []string{"127.0.0.1", "169.254.169.254", "192.168.1.1", "10.2.3.5", "100.64.1.2", "224.0.0.1", "::1"} {
		if permitted(net.ParseIP(ip), relay) {
			t.Errorf("unexpected peer %s", ip)
		}
	}
	if !permitted(relay, relay) || !permitted(net.ParseIP("203.0.113.12"), relay) {
		t.Fatal("relay or unicast peer rejected")
	}
	conn := restricted{relay: relay}
	if _, err := conn.WriteTo(nil, &net.UDPAddr{IP: relay, Port: 53}); err != denied {
		t.Fatal("relay host allowed outside allocation range")
	}
}

// Accept a real SSH session on loopback but inspect the payload instead of running
// the installer. A failed host-key check must happen before user authentication.
func TestSSHDeploy(t *testing.T) {
	for _, pin := range []string{"valid", "mismatch"} {
		t.Run(pin, func(t *testing.T) {
			_, private, err := ed25519.GenerateKey(rand.Reader)
			if err != nil {
				t.Fatal(err)
			}
			signer, err := ssh.NewSignerFromKey(private)
			if err != nil {
				t.Fatal(err)
			}
			listener, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1)})
			if err != nil {
				t.Fatal(err)
			}
			defer listener.Close()
			deadline := time.Now().Add(8 * time.Second)
			_ = listener.SetDeadline(deadline)
			job := deployment{Host: "127.0.0.1", SSHPort: listener.Addr().(*net.TCPAddr).Port, Login: "relay", Password: "test-only-password",
				Fingerprint: ssh.FingerprintSHA256(signer.PublicKey()), Config: Config{Address: "192.0.2.10", Bind: "0.0.0.0", Port: 3478, Secret: strings.Repeat("x", 64)}}
			if pin == "mismatch" {
				job.Fingerprint = "SHA256:" + strings.Repeat("a", 43)
			}
			auth := false
			cfg := &ssh.ServerConfig{PasswordCallback: func(meta ssh.ConnMetadata, pw []byte) (*ssh.Permissions, error) {
				auth = true
				if meta.User() != job.Login || string(pw) != job.Password {
					return nil, denied
				}
				return nil, nil
			}}
			cfg.AddHostKey(signer)
			binary := []byte("test-agent")
			result := make(chan error, 1)
			go func() { result <- deploy(job, binary) }()
			socket, err := listener.Accept()
			if err != nil {
				t.Fatal(err)
			}
			defer socket.Close()
			_ = socket.SetDeadline(deadline)
			server, channels, requests, err := ssh.NewServerConn(socket, cfg)
			if pin == "mismatch" {
				if err == nil || auth {
					t.Fatal("credentials sent to an untrusted host")
				}
				if e := <-result; e == nil || e.Error() != "HOST_KEY" {
					t.Fatalf("wrong pin error: %v", e)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			defer server.Close()
			go ssh.DiscardRequests(requests)
			incoming := <-channels
			if incoming == nil || incoming.ChannelType() != "session" || !auth {
				t.Fatal("missing authenticated session")
			}
			channel, commands, err := incoming.Accept()
			if err != nil {
				t.Fatal(err)
			}
			defer channel.Close()
			req := <-commands
			var exec struct{ Command string }
			if req == nil || req.Type != "exec" || ssh.Unmarshal(req.Payload, &exec) != nil || exec.Command != "sudo -n sh -c '"+install+"'" {
				t.Fatal("unexpected SSH command")
			}
			if err = req.Reply(true, nil); err != nil {
				t.Fatal(err)
			}
			payload, err := io.ReadAll(channel)
			if err != nil {
				t.Fatal(err)
			}
			if bytes.Contains(payload, []byte(job.Password)) {
				t.Fatal("credentials leaked into archive")
			}
			config, _ := json.Marshal(job.Config)
			expected := map[string][]byte{"turn.json": config, "sibtrack-turn": binary, "sibtrack-turn.service": []byte(unit)}
			archive := tar.NewReader(bytes.NewReader(payload))
			for {
				header, e := archive.Next()
				if e == io.EOF {
					break
				}
				if e != nil {
					t.Fatal(e)
				}
				data, e := io.ReadAll(archive)
				if e != nil || !bytes.Equal(data, expected[header.Name]) || header.Mode&0077 != 0 {
					t.Fatalf("unexpected contents or permissions: %s", header.Name)
				}
				delete(expected, header.Name)
			}
			if len(expected) != 0 {
				t.Fatal("incomplete deployment")
			}
			if _, err = channel.SendRequest("exit-status", false, ssh.Marshal(struct{ Code uint32 }{0})); err != nil {
				t.Fatal(err)
			}
			channel.Close()
			if err = <-result; err != nil {
				t.Fatal(err)
			}
		})
	}
}
