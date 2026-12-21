package tunnel

import (
	"os/exec"
	"sync"
	"syscall"
	"unsafe"
)

// SSH must not outlive Studio: Windows does not end a child with its parent,
// and a forward left behind holds the ports the next start needs. Every SSH
// joins one job that Windows closes, and so ends, when this process ends in
// any way, also when it is killed.
var (
	kernel32        = syscall.NewLazyDLL("kernel32.dll")
	createJobObject = kernel32.NewProc("CreateJobObjectW")
	setJobInfo      = kernel32.NewProc("SetInformationJobObject")
	assignToJob     = kernel32.NewProc("AssignProcessToJobObject")
	jobOnce         sync.Once
	job             uintptr
)

type jobLimits struct {
	PerProcessUserTimeLimit int64
	PerJobUserTimeLimit     int64
	LimitFlags              uint32
	MinimumWorkingSetSize   uintptr
	MaximumWorkingSetSize   uintptr
	ActiveProcessLimit      uint32
	Affinity                uintptr
	PriorityClass           uint32
	SchedulingClass         uint32
}

type jobExtendedLimits struct {
	Basic                 jobLimits
	IoInfo                [6]uint64
	ProcessMemoryLimit    uintptr
	JobMemoryLimit        uintptr
	PeakProcessMemoryUsed uintptr
	PeakJobMemoryUsed     uintptr
}

const (
	jobObjectExtendedLimitInformation = 9
	jobKillOnClose                    = 0x2000
	processSetQuota                   = 0x0100
	processTerminate                  = 0x0001
)

func bindToStudio(cmd *exec.Cmd) {
	jobOnce.Do(func() {
		h, _, _ := createJobObject.Call(0, 0)
		if h == 0 {
			return
		}
		info := jobExtendedLimits{Basic: jobLimits{LimitFlags: jobKillOnClose}}
		if ok, _, _ := setJobInfo.Call(h, jobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&info)), unsafe.Sizeof(info)); ok == 0 {
			_ = syscall.CloseHandle(syscall.Handle(h))
			return
		}
		job = h
	})
	if job == 0 || cmd.Process == nil {
		return
	}
	p, err := syscall.OpenProcess(processSetQuota|processTerminate, false, uint32(cmd.Process.Pid))
	if err != nil {
		return
	}
	defer syscall.CloseHandle(p)
	_, _, _ = assignToJob.Call(job, uintptr(p))
}
