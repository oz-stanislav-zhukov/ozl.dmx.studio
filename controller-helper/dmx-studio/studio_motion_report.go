package dmxstudio

// A diagnostic for the existing arbitration. This does not grant motion,
// mutate a lease, or describe the physical position of either motor.
func (f *Feature) studioMotionReport(fx map[string]any, spec fixtureManualSpec, mode string) map[string]any {
	key := spec.fixture
	on, _ := fx["motionEnabled"].(bool)
	_, held := f.manual.heldHeads[key]
	source := "operator_program"
	switch {
	case f.Running && mode == "manual":
		source = "manual_lease"
	case f.Running && f.manual.leases[key] != nil:
		source = "manual_return"
	case f.Running && f.manual.autoHeads[key] != nil:
		source = "session_auto"
	case f.Running && held:
		source = "last_manual_command"
	case key.Profile == panelProfile && !on:
		source = "fixture_park"
	case studioOwnsLights(f.Config):
		if spec.directHead {
			source = "studio_score"
		} else {
			source = "studio_profile_motion"
		}
	}
	out := map[string]any{
		"outputRunning": f.Running, "headFrameSource": source, "fixtureMotionEnabled": on,
		"wholeHeadDirectVerified": spec.directHead, "fixtureMotionGateApplies": key.Profile == panelProfile,
	}
	if key.Profile == panelProfile {
		panel := map[string]string{}
		for i, name := range panelNames {
			lane, _ := f.panelLaneFor(fx, i)
			state := "no_reviewed_axis_map"
			switch {
			case lane == nil:
				if on {
					state = "no_reviewed_axis_enabled"
				}
			case !f.Running || !lane.started:
				state = "reviewed_waiting_for_output"
			default:
				state = lane.mode
			}
			panel[name] = state
		}
		out["panelPositionControl"] = panel
	}
	return out
}
