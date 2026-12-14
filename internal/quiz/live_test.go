package quiz

import (
	"context"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/chromedp/cdproto/fetch"
	"github.com/chromedp/chromedp"
)

// Explicit opt-in. Only the model is live. Fulfill every Chrome request from
// this fixture so there is no real participant or submission on На Урок.
func TestLiveVision(t *testing.T) {
	if os.Getenv("KT_LIVE_VISION") != "1" {
		t.Skip("set KT_LIVE_VISION=1 for a billed DeepSeek test on simulated quiz screens")
	}
	key, err := os.ReadFile(os.Getenv("DEEPSEEK_API_KEY_FILE"))
	if err != nil || len(key) == 0 {
		t.Fatal("configure DEEPSEEK_API_KEY_FILE")
	}
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Minute)
	defer cancel()
	tab, cleanup, err := launch(ctx, os.Getenv("KT_TEST_CHROME"))
	if err != nil {
		t.Fatal(err)
	}
	defer cleanup()
	const fixture = `<!doctype html><meta charset=utf-8><style>
	*{box-sizing:border-box}body{font:24px Arial;text-align:center;margin:90px auto;width:560px;color:#202838;background:#f4f6f9}
	section{background:white;border-radius:20px;padding:36px}button,input{font:inherit;width:100%;padding:20px;margin:12px 0;border:2px solid #adbabc;border-radius:10px}button{background:orange;border:0}button:disabled{opacity:0.4}
	</style><section id="join"><h1>Приєднатися до тесту</h1>Код від учителя <b>0123456</b><p>Прізвище та ім’я</p>
	<input id="p" oninput="go.disabled=!this.value"><button id="go" disabled onclick="if (p.value==='Лис Олена') {this.parentNode.hidden=true; question.hidden=false}">Приєднатись</button></section>
	<section id="question" hidden><b>Запитання 1 з 1</b><h1>Скільки буде 12 + 7?</h1><button onclick="finish(0)">17</button><button onclick="finish(1)">19</button><button onclick="finish(0)">21</button></section>
	<script>function finish(score){document.body.innerHTML='<section><h1>Тест завершено</h1><p>Оцінка: '+score*12+' / 12</p><p>Правильних відповідей: '+score+'</p><p>Неправильних відповідей: '+(1-score)+'</p><p>Всього запитань: 1</p><p>Результат: '+score*100+'%</p></section>'; document.title='score-'+score}</script>`
	if err := tab.navigate(exampleLink, func(req *fetch.EventRequestPaused) {
		_, _ = chromedp.Call(tab.ctx, fetch.FulfillRequest, fetch.FulfillRequestParams{RequestID: req.RequestID, ResponseCode: 200, ResponseHeaders: []*fetch.HeaderEntry{{Name: "Content-Type", Value: "text/html; charset=utf-8"}}, Body: []byte(fixture)})
	}); err != nil {
		t.Fatal(err)
	}
	model := newModel(strings.TrimSpace(string(key)))
	var calls int
	choose := func(ctx context.Context, frame []byte, lang string, previous []Step) (Step, error) {
		if calls >= 6 {
			return Step{}, errModel
		}
		calls++
		step, err := model.choose(ctx, frame, lang, previous)
		t.Logf("frame %d: %s", calls, step.Action)
		return step, err
	}
	var last Progress
	state := play(ctx, tab, Input{exampleLink, "Лис Олена", "uk"}, choose, model.summarize, func(p Progress) { last = p }, 300*time.Millisecond)
	if state != "done" {
		t.Fatalf("run ended with %s", state)
	}
	if title, err := chromedp.Run(tab.ctx, chromedp.Title()); err != nil || title != "score-1" {
		t.Fatal("the visual agent did not score 1/1 on the local fixture")
	}
	r := last.Result
	if len(last.Frame) == 0 || r == nil || r.Grade == nil || *r.Grade != 12 || r.Correct == nil || *r.Correct != 1 || r.Incorrect == nil || *r.Incorrect != 0 || r.Percent == nil || *r.Percent != 100 {
		t.Fatal("missing or inaccurate final screen summary")
	}
}
