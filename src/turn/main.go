// SibTrack's dedicated relay. One binary for the managed child and standalone agents.
package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"syscall"
	"time"

	"github.com/pion/turn/v5"
)

const realm = "sibtrack"
const firstPort, lastPort = 49160, 49259

type Config struct {
	Address string `json:"address"`
	Bind    string `json:"bind"`
	Port    int    `json:"port"`
	Secret  string `json:"secret"`
}

func (c Config) valid() bool {
	ip := net.ParseIP(c.Address)
	return ip.To4() != nil && (ip.IsGlobalUnicast() || ip.IsLoopback()) && net.ParseIP(c.Bind).To4() != nil &&
		c.Port >= 1024 && c.Port <= 65535 && (c.Port < firstPort || c.Port > lastPort) && len(c.Secret) >= 32
}

// Only WebRTC UDP allocations are allowed, including for TURN over TCP.
// A private relay can talk to its other allocations, not arbitrary LAN services.
type generator struct {
	*turn.RelayAddressGeneratorPortRange
}
type restricted struct {
	net.PacketConn
	relay net.IP
}

var denied = errors.New("relay destination not permitted")

func permitted(ip, relay net.IP) bool {
	v := ip.To4()
	return v != nil && (ip.Equal(relay) || (ip.IsGlobalUnicast() && !ip.IsPrivate() &&
		!(v[0] == 100 && v[1] >= 64 && v[1] <= 127) && v[0] < 224 && v[0] != 0))
}

func (c restricted) WriteTo(b []byte, addr net.Addr) (int, error) {
	p, ok := addr.(*net.UDPAddr)
	if !ok || !permitted(p.IP, c.relay) || (p.IP.Equal(c.relay) && (p.Port < firstPort || p.Port > lastPort)) {
		return 0, denied
	}
	return c.PacketConn.WriteTo(b, addr)
}
func (g generator) AllocatePacketConn(cfg turn.AllocateListenerConfig) (net.PacketConn, net.Addr, error) {
	if cfg.RequestedPort != 0 && (cfg.RequestedPort < firstPort || cfg.RequestedPort > lastPort) {
		return nil, nil, denied
	}
	c, a, err := g.RelayAddressGeneratorPortRange.AllocatePacketConn(cfg)
	if err != nil {
		return nil, nil, err
	}
	return restricted{c, g.RelayAddress}, a, nil
}
func (generator) AllocateConn(turn.AllocateConnConfig) (net.Conn, error) { return nil, denied }
func (generator) AllocateListener(turn.AllocateListenerConfig) (net.Listener, net.Addr, error) {
	return nil, nil, denied
}

func serve(config Config, managed bool) error {
	endpoint := net.JoinHostPort(config.Bind, strconv.Itoa(config.Port))
	udp, err := net.ListenPacket("udp4", endpoint)
	if err != nil {
		return err
	}
	defer udp.Close()
	tcp, err := net.Listen("tcp4", endpoint)
	if err != nil {
		return err
	}
	defer tcp.Close()
	public := net.ParseIP(config.Address).To4()
	policy := func(_ net.Addr, peer net.IP) bool { return permitted(peer, public) }
	allocator := func() generator {
		return generator{&turn.RelayAddressGeneratorPortRange{RelayAddress: public, Address: config.Bind, MinPort: firstPort, MaxPort: lastPort}}
	}
	server, err := turn.NewServer(turn.ServerConfig{
		Realm: realm, AuthHandler: turn.LongTermTURNRESTAuthHandler(config.Secret, nil),
		PacketConnConfigs: []turn.PacketConnConfig{{PacketConn: udp, RelayAddressGenerator: allocator(), PermissionHandler: policy}},
		ListenerConfigs:   []turn.ListenerConfig{{Listener: tcp, RelayAddressGenerator: allocator(), PermissionHandler: policy}},
	})
	if err != nil {
		return err
	}
	defer server.Close()
	halt := make(chan os.Signal, 1)
	signal.Notify(halt, os.Interrupt, syscall.SIGTERM)
	defer signal.Stop(halt)
	if managed {
		// The parent holds stdin open; even an unclean API exit releases our ports.
		go func() { _, _ = io.Copy(io.Discard, os.Stdin); halt <- os.Interrupt }()
	}
	fmt.Println("READY")
	<-halt
	return nil
}

// Verify an authenticated allocation, not just that the destination answers STUN.
func probe(config Config) error {
	conn, err := net.ListenPacket("udp4", "0.0.0.0:0")
	if err != nil {
		return err
	}
	defer conn.Close()
	endpoint := net.JoinHostPort(config.Address, strconv.Itoa(config.Port))
	user, pass, err := turn.GenerateLongTermTURNRESTCredentials(config.Secret, "health", time.Minute)
	if err != nil {
		return err
	}
	client, err := turn.NewClient(&turn.ClientConfig{Conn: conn, STUNServerAddr: endpoint, TURNServerAddr: endpoint,
		Realm: realm, Username: user, Password: pass})
	if err != nil {
		return err
	}
	defer client.Close()
	if err = client.Listen(); err != nil {
		return err
	}
	r, err := client.Allocate()
	if err != nil {
		return err
	}
	defer r.Close()
	addr := r.LocalAddr().(*net.UDPAddr)
	if !addr.IP.Equal(net.ParseIP(config.Address)) || addr.Port < firstPort || addr.Port > lastPort {
		return denied
	}
	return nil
}

func run() error {
	mode := "agent"
	if len(os.Args) > 1 {
		mode = os.Args[1]
	}
	if mode == "check" {
		return nil
	}
	var c Config
	if mode == "agent" {
		exe, err := os.Executable()
		if err != nil {
			return err
		}
		dir := os.Getenv("CREDENTIALS_DIRECTORY")
		if dir == "" {
			dir = filepath.Dir(exe)
		}
		f, err := os.Open(filepath.Join(dir, "turn.json"))
		if err != nil {
			return err
		}
		defer f.Close()
		if err = json.NewDecoder(f).Decode(&c); err != nil {
			return err
		}
	} else if mode == "deploy" || mode == "package" {
		return distribute(mode)
	} else if err := json.NewDecoder(os.Stdin).Decode(&c); err != nil {
		return err
	}
	if !c.valid() {
		return errors.New("invalid TURN settings")
	}
	switch mode {
	case "probe":
		return probe(c)
	case "managed", "agent":
		return serve(c, mode == "managed")
	}
	return errors.New("invalid operation")
}

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "SibTrack TURN:", err)
		os.Exit(1)
	}
}
