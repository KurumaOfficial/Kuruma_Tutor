package quiz

import (
	"context"
	"testing"
)

type scriptedScreen struct {
	frame   []byte
	actions []string
}

func (s *scriptedScreen) capture() ([]byte, error)    { return s.frame, nil }
func (s *scriptedScreen) finalFrame() ([]byte, error) { return []byte("final screenshot"), nil }
func (s *scriptedScreen) apply(step Step, _ string) error {
	s.actions = append(s.actions, step.Action)
	return nil
}

func TestRunnerStopsBeforeUnexpectedActions(t *testing.T) {
	for _, tc := range []struct {
		name, action, want string
	}{
		{"manual verification", "blocked", "blocked"},
		{"premature answer", "answer", "blocked"},
		{"false result", "done", "blocked"},
		{"waiting room", "wait", "stalled"},
		{"screen changed during inference", "name", "stalled"},
		{"cancel during inference", "name", "stopped"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			tab := &scriptedScreen{frame: []byte{0}}
			calls := 0
			choose := func(context.Context, []byte, string, []Step) (Step, error) {
				calls++
				switch tc.name {
				case "screen changed during inference":
					tab.frame = []byte{byte(calls)}
				case "cancel during inference":
					cancel()
				}
				x, y := 100, 200
				return Step{Action: tc.action, X: &x, Y: &y, Note: "status"}, nil
			}
			got := play(ctx, tab, Input{exampleLink, "Test User", "en"}, choose, nil, func(Progress) {}, 0)
			if got != tc.want || len(tab.actions) != 0 || calls > 9 {
				t.Fatalf("state %s, actions %v, calls %d", got, tab.actions, calls)
			}
		})
	}
}

func TestRunnerRetainsEntryAndBoundsHistory(t *testing.T) {
	tab := &scriptedScreen{frame: []byte{1}}
	choose := func(_ context.Context, _ []byte, _ string, history []Step) (Step, error) {
		n := len(tab.actions)
		x, y := 20*n, 150
		if n > 1 && (len(history) > 7 || history[0].Action != "name" || history[1].Action != "join") {
			t.Fatalf("lost entry at step %d", n)
		}
		s := Step{Action: "answer", X: &x, Y: &y}
		switch n {
		case 0:
			s.Action = "name"
		case 1:
			s.Action = "join"
		case 12:
			return Step{Action: "done", Note: "finished"}, nil
		}
		return s, nil
	}
	var last Progress
	read := func(_ context.Context, frame []byte) *Result {
		if string(frame) != "final screenshot" {
			t.Fatal("transcribed an earlier frame")
		}
		return parseResult(`{"grade":9,"maxGrade":12,"correct":8,"incorrect":2,"total":10}`)
	}
	if got := play(t.Context(), tab, Input{exampleLink, "Test User", "en"}, choose, read, func(p Progress) { last = p }, 0); got != "done" || len(tab.actions) != 12 {
		t.Fatalf("state %s, actions %v", got, tab.actions)
	}
	if string(last.Frame) != "final screenshot" || last.Result == nil || last.Result.Grade == nil || *last.Result.Grade != 9 {
		t.Fatal("missing final image or grade")
	}
}
