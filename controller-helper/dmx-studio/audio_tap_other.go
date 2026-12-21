//go:build !linux

package dmxstudio

// No Engine master tap here: samples come from push (the browser stage).
func (f *Feature) audioLoop() {
	defer close(f.audioDone)
	<-f.stop
}
