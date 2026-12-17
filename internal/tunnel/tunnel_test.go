package tunnel

import "testing"

func TestLoopbackOnly(t *testing.T) {
	for _, s := range []string{"127.0.0.1:17835", "localhost:17835", "[::1]:17835"} {
		if _, err := WebAddress(s); err != nil {
			t.Error(s, err)
		}
	}
	for _, s := range []string{":17835", "0.0.0.0:17835", "192.168.1.1:17835", "127.0.0.1:0", "127.0.0.1:65536"} {
		if _, err := WebAddress(s); err == nil {
			t.Error("accepted", s)
		}
	}
}
