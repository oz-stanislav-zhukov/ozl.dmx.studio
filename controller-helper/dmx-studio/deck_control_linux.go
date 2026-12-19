//go:build linux

package dmxstudio

import (
	"encoding/binary"
	"errors"
	"fmt"
	"runtime"
	"strings"
	"time"
	"unsafe"

	"golang.org/x/sys/unix"
)

// Studio deck control (2026-12-19, owner request): a second sequencer client
// that (1) listens to the panel's own port read-only, to know where the
// physical faders are, and (2) sends the panel's own messages straight to
// Engine's input for that panel ("Midi::In::Control Surface"), so Engine
// handles them exactly like a button press or fader move on the console.

var (
	ioctlSeqSubscribe       = seqIOCTL(1, 0x30, unsafe.Sizeof(seqSubscribe{}))
	ioctlSeqQueryNextClient = seqIOCTL(3, 0x51, unsafe.Sizeof(seqClientInfo{}))
	ioctlSeqQueryNextPort   = seqIOCTL(3, 0x52, unsafe.Sizeof(seqPortInfo{}))
)

type seqSubscribe struct {
	Sender, Dest  seqAddr
	Voices, Flags uint32
	Queue         uint8
	Pad           [3]byte
	Reserved      [64]byte
}

const (
	engineInputClient = "Midi::In::Control Surface"
	panelClient       = "Control Surface"
)

type alsaPanel struct {
	fd           int
	self, engine seqAddr
}

func openPanelMIDI() (panelMIDI, error) {
	fd, err := unix.Open("/dev/snd/seq", unix.O_RDWR|unix.O_NONBLOCK|unix.O_CLOEXEC, 0)
	if err != nil {
		return nil, err
	}
	p := &alsaPanel{fd: fd}
	ok := false
	defer func() {
		if !ok {
			unix.Close(fd)
		}
	}()
	var id int32
	if err = seqIoctl(fd, ioctlSeqClientID, unsafe.Pointer(&id)); err != nil {
		return nil, err
	}
	info := seqClientInfo{Client: id}
	if err = seqIoctl(fd, ioctlSeqGetClientInfo, unsafe.Pointer(&info)); err != nil {
		return nil, err
	}
	info.Name = [64]byte{}
	copy(info.Name[:], "OZL-Studio-Deck-Control")
	if err = seqIoctl(fd, ioctlSeqSetClientInfo, unsafe.Pointer(&info)); err != nil {
		return nil, err
	}
	// CAP_READ | CAP_WRITE | CAP_SUBS_WRITE: we send, and receive the panel.
	port := seqPortInfo{Addr: seqAddr{Client: uint8(id)}, Capability: 1 | 2 | 1<<6, Type: 1<<1 | 1<<20, MIDIChannels: 16}
	copy(port.Name[:], "Studio Deck Control")
	if err = seqIoctl(fd, ioctlSeqCreatePort, unsafe.Pointer(&port)); err != nil {
		return nil, err
	}
	p.self = port.Addr
	engine, ok1 := p.find(engineInputClient)
	panel, ok2 := p.find(panelClient)
	if !ok1 || !ok2 {
		return nil, fmt.Errorf("Engine panel MIDI ports not found")
	}
	p.engine = engine
	sub := seqSubscribe{Sender: panel, Dest: p.self}
	if err = seqIoctl(fd, ioctlSeqSubscribe, unsafe.Pointer(&sub)); err != nil {
		return nil, fmt.Errorf("listen to panel: %w", err)
	}
	ok = true
	return p, nil
}

// find returns port 0 of the client with exactly this name.
func (p *alsaPanel) find(name string) (seqAddr, bool) {
	c := seqClientInfo{Client: -1}
	for seqIoctl(p.fd, ioctlSeqQueryNextClient, unsafe.Pointer(&c)) == nil {
		if strings.TrimRight(string(c.Name[:]), "\x00") == name {
			port := seqPortInfo{Addr: seqAddr{Client: uint8(c.Client), Port: 255}}
			if seqIoctl(p.fd, ioctlSeqQueryNextPort, unsafe.Pointer(&port)) == nil {
				return port.Addr, true
			}
		}
	}
	return seqAddr{}, false
}

func (p *alsaPanel) write(ev seqEvent) error {
	ev.Queue = 253 // direct
	ev.Source = p.self
	ev.Dest = p.engine
	buf := (*[unsafe.Sizeof(seqEvent{})]byte)(unsafe.Pointer(&ev))[:]
	for {
		_, err := unix.Write(p.fd, buf)
		runtime.KeepAlive(&ev)
		if errors.Is(err, unix.EINTR) {
			continue
		}
		return err
	}
}

func (p *alsaPanel) Note(ch, note, velocity int) error {
	ev := seqEvent{Type: 6}
	if velocity == 0 {
		ev.Type = 7
	}
	ev.Data[0] = uint32(ch) | uint32(note)<<8 | uint32(velocity)<<16
	return p.write(ev)
}

func (p *alsaPanel) CC(ch, cc, value int) error {
	ev := seqEvent{Type: 10}
	ev.Data[0], ev.Data[1], ev.Data[2] = uint32(ch), uint32(cc), uint32(value)
	return p.write(ev)
}

// Listen reports controller messages the physical panel sends.
func (p *alsaPanel) Listen(stop <-chan struct{}, cc func(ch, param, value int)) {
	buf := make([]byte, 4096)
	fds := []unix.PollFd{{Fd: int32(p.fd), Events: unix.POLLIN}}
	for {
		select {
		case <-stop:
			return
		default:
		}
		if _, err := unix.Poll(fds, 250); err != nil && !errors.Is(err, unix.EINTR) {
			time.Sleep(time.Second)
			continue
		}
		n, err := unix.Read(p.fd, buf)
		if err != nil {
			continue
		}
		for b := buf[:n]; len(b) >= 28; {
			ev, d := b[:28], b[16:28]
			b = b[28:]
			if ev[1]&12 != 0 { // variable-length payload (SysEx): skip it
				size := int(binary.NativeEndian.Uint32(d[0:]))
				if size > len(b) {
					break
				}
				b = b[size:]
				continue
			}
			if ev[0] == 10 && ev[12] != p.self.Client { // controller events from the panel
				cc(int(d[0]&15), int(binary.NativeEndian.Uint32(d[4:])), int(int32(binary.NativeEndian.Uint32(d[8:]))))
			}
		}
	}
}

func (p *alsaPanel) Close() error { return unix.Close(p.fd) }
