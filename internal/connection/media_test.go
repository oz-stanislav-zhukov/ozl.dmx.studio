package connection

import (
	"net"
	"testing"

	"ozl.dmx.studio/internal/tunnel"
)

func TestOccupiedOptionalMediaPortCannotAffectDMX(t *testing.T) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	c := Defaults()
	primary := &tunnel.Session{}
	m := New(c, "", "must-not-execute", c.WebAddress)
	m.session = primary
	m.connected = true
	m.active = &c
	if err = m.ConfigureMedia(l.Addr().(*net.TCPAddr).Port); err != nil {
		t.Fatal(err)
	}
	m.startMedia(primary, c)
	if media, _, _ := m.MediaEndpoint(); media != "" {
		t.Fatal("claimed ownership of occupied port")
	}
	if base, host := m.Endpoint(); base == "" || host == "" || !m.State().Connected {
		t.Fatal("optional port conflict interrupted primary tunnel")
	}
}
