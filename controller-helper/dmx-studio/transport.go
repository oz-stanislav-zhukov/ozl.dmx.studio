package dmxstudio

import "encoding/binary"

// ArtNet builds an ArtDmx packet (530 bytes).
func ArtNet(universe int, sequence byte, frame []byte) []byte {
	p := make([]byte, 18, 530)
	copy(p, "Art-Net\x00")
	binary.LittleEndian.PutUint16(p[8:], 0x5000)
	binary.BigEndian.PutUint16(p[10:], 14)
	p[12], p[13] = sequence, 0
	binary.LittleEndian.PutUint16(p[14:], uint16(universe-1))
	binary.BigEndian.PutUint16(p[16:], 512)
	return append(p, frame[:512]...)
}

// SACN builds an E1.31 data packet (638 bytes).
func SACN(universe int, sequence byte, frame, cid []byte, terminated bool) []byte {
	p := make([]byte, 638)
	copy(p, "\x00\x10\x00\x00ASC-E1.17\x00\x00\x00")
	binary.BigEndian.PutUint16(p[16:], 0x7000|622)
	binary.BigEndian.PutUint32(p[18:], 4)
	copy(p[22:38], cid)
	binary.BigEndian.PutUint16(p[38:], 0x7000|600)
	binary.BigEndian.PutUint32(p[40:], 2)
	copy(p[44:108], "EngineX DMX Studio")
	p[108] = 100
	p[111] = sequence
	if terminated {
		p[112] = 0x40
	}
	binary.BigEndian.PutUint16(p[113:], uint16(universe))
	binary.BigEndian.PutUint16(p[115:], 0x7000|523)
	p[117], p[118] = 2, 0xA1
	binary.BigEndian.PutUint16(p[119:], 0)
	binary.BigEndian.PutUint16(p[121:], 1)
	binary.BigEndian.PutUint16(p[123:], 513)
	p[125] = 0
	copy(p[126:], frame[:512])
	return p
}

// adapter is one output route.
type adapter interface {
	send(frame []byte) error
	close()
}

// ioctl retries EINTR: Go's preemption signals interrupt raw syscalls.
