package domain

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/mail"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	_ "time/tzdata"
	"unicode"
	"unicode/utf8"
)

const DateLayout = "2006-01-02"
const Duration = time.Hour

var Oslo = func() *time.Location {
	loc, err := time.LoadLocation("Europe/Oslo")
	if err != nil {
		panic(err)
	}
	return loc
}()

type Error struct{ Code, Message string }

func (e *Error) Error() string     { return e.Message }
func Invalid(message string) error { return &Error{"invalid_request", message} }

var (
	ErrConflict    = &Error{"slot_conflict", "Это время больше недоступно. Выберите другой слот."}
	ErrIdempotency = &Error{"idempotency_conflict", "Этот запрос уже использован для другой записи."}
	ErrNotFound    = &Error{"not_found", "Запись не найдена."}
	ErrUnavailable = errors.New("storage unavailable")
)

type Weekly [7][]string

func DefaultWeekly() Weekly {
	return Weekly{{}, {"16:00", "17:30", "19:00"}, {"16:00", "17:30", "19:00"}, {"16:00", "17:30", "19:00"}, {"16:00", "17:30", "19:00"}, {"16:00", "17:30", "19:00"}, {"11:00", "13:00"}}
}
func (w Weekly) View() map[string][]string {
	out := make(map[string][]string, 7)
	for i, slots := range w {
		out[strconv.Itoa(i)] = append([]string{}, slots...)
	}
	return out
}

var timePattern = regexp.MustCompile(`^(?:[01][0-9]|2[0-3]):[0-5][0-9]$`)

func NormalizeWeekly(input map[string][]string) (Weekly, error) {
	var w Weekly
	if len(input) != 7 {
		return w, Invalid("Укажите расписание для всех семи дней.")
	}
	for i := range w {
		slots, ok := input[strconv.Itoa(i)]
		if !ok || slots == nil {
			return w, Invalid("Для каждого дня нужен список времени.")
		}
		w[i] = append([]string{}, slots...)
		for _, slot := range w[i] {
			if !timePattern.MatchString(slot) {
				return w, Invalid("Используйте формат ЧЧ:ММ.")
			}
		}
		slices.Sort(w[i])
		w[i] = slices.Compact(w[i])
		if len(w[i]) > 20 {
			return w, Invalid("На один день можно добавить до 20 уникальных слотов.")
		}
	}
	return w, nil
}

type BookingInput struct {
	Date  string `json:"date"`
	Time  string `json:"time"`
	Name  string `json:"name"`
	Email string `json:"email"`
	Topic string `json:"topic"`
	Note  string `json:"note"`
	Phone string `json:"phone,omitempty"`
	Mode  string `json:"mode,omitempty"`
	Lang  string `json:"lang,omitempty"`
}

func (in *BookingInput) Normalize() error {
	if _, err := ParseDate(in.Date); err != nil {
		return err
	}
	if !timePattern.MatchString(in.Time) {
		return Invalid("Укажите время в формате ЧЧ:ММ.")
	}
	var err error
	if in.Name, err = Text(in.Name, 2, 80, false); err != nil {
		return Invalid("Имя должно содержать от 2 до 80 символов.")
	}
	if in.Email, err = Text(in.Email, 0, 180, false); err != nil {
		return Invalid("Укажите корректный email.")
	}
	if in.Email != "" {
		address, err := mail.ParseAddress(in.Email)
		if err != nil || address.Address != in.Email || !strings.Contains(in.Email, "@") {
			return Invalid("Укажите корректный email.")
		}
		local, host, _ := strings.Cut(in.Email, "@")
		in.Email = local + "@" + strings.ToLower(host)
	}
	if in.Phone, err = NormalizePhone(in.Phone); err != nil {
		return err
	}
	if in.Email == "" && in.Phone == "" {
		return Invalid("Укажите телефон или email.")
	}
	if in.Mode != "" && in.Mode != "online" && in.Mode != "inperson" {
		return Invalid("Выберите формат занятия.")
	}
	switch in.Lang {
	case "ua":
		in.Lang = "uk"
	case "no":
		in.Lang = "nb"
	case "", "uk", "ru", "en", "nb":
	default:
		return Invalid("Выберите поддерживаемый язык.")
	}
	if in.Topic, err = Text(in.Topic, 0, 120, false); err != nil {
		return Invalid("Тема должна содержать не более 120 символов.")
	}
	if in.Note, err = Text(in.Note, 0, 600, true); err != nil {
		return Invalid("Комментарий должен содержать не более 600 символов.")
	}
	return nil
}

var internationalPhone = regexp.MustCompile(`^\+[1-9][0-9]{6,14}$`)

func NormalizePhone(value string) (string, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return "", nil
	}
	input := phoneSearch(value)
	if local, international := strings.CutPrefix(input, "00"); international {
		input = "+" + local
	} else if len(input) == 8 && !strings.HasPrefix(input, "+") {
		input = "+47" + input
	}
	if len(value) > 32 || !internationalPhone.MatchString(input) {
		return "", Invalid("Укажите корректный номер телефона.")
	}
	return input, nil
}

func phoneSearch(value string) string {
	return strings.Map(func(r rune) rune {
		if unicode.IsSpace(r) || r == '-' || r == '(' || r == ')' || r == '.' {
			return -1
		}
		return r
	}, value)
}

func Text(s string, min, max int, multiline bool) (string, error) {
	s = strings.TrimSpace(strings.ReplaceAll(strings.ReplaceAll(s, "\r\n", "\n"), "\r", "\n"))
	n := utf8.RuneCountInString(s)
	if n < min || n > max || !utf8.ValidString(s) {
		return "", Invalid("Недопустимая длина текста.")
	}
	for _, r := range s {
		if unicode.IsControl(r) && (!multiline || (r != '\n' && r != '\t')) {
			return "", Invalid("Недопустимый символ.")
		}
	}
	return s, nil
}

type Booking struct {
	BookingInput
	ID                         string    `json:"id"`
	StartAt                    time.Time `json:"startAt"`
	EndAt                      time.Time `json:"endAt"`
	Status                     string    `json:"status"`
	CreatedAt, CancelledAt     time.Time `json:"-"`
	PayloadHash, CalendarToken string    `json:"-"`
}

func (b Booking) CalendarURL() string { return "/api/v1/calendar/" + b.CalendarToken + ".ics" }

type PublicBooking struct {
	ID      string    `json:"id"`
	Date    string    `json:"date"`
	Time    string    `json:"time"`
	StartAt time.Time `json:"startAt"`
	EndAt   time.Time `json:"endAt"`
	Status  string    `json:"status"`
}
type Confirmation struct {
	Booking     PublicBooking `json:"booking"`
	CalendarURL string        `json:"calendarUrl"`
	EmailStatus string        `json:"emailStatus"`
}
type Block struct {
	Date      string    `json:"date"`
	Reason    string    `json:"reason"`
	Active    bool      `json:"-"`
	UpdatedAt time.Time `json:"-"`
}
type Event struct {
	ID, BookingID, Kind, Status string
	Attempts                    int
	NextAt, UpdatedAt           time.Time
}

const (
	EmailReminder    = "email_reminder"
	TelegramReminder = "telegram_reminder"
)

func (e Event) IsReminder() bool { return e.Kind == EmailReminder || e.Kind == TelegramReminder }

type State struct {
	Weekly   Weekly
	Bookings []Booking
	Blocks   []Block
	Events   []Event
}

func NewState() *State { return &State{Weekly: DefaultWeekly()} }
func (s *State) Clone() *State {
	n := *s
	n.Bookings = slices.Clone(s.Bookings)
	n.Blocks = slices.Clone(s.Blocks)
	n.Events = slices.Clone(s.Events)
	return &n
}

func (s *State) Confirmation(b Booking) Confirmation {
	status := "disabled"
	for _, event := range s.Events {
		if event.BookingID == b.ID && event.Kind == "email_confirmation" {
			status = event.Status
			break
		}
	}
	return Confirmation{PublicBooking{b.ID, b.Date, b.Time, b.StartAt, b.EndAt, b.Status}, b.CalendarURL(), status}
}
func (s *State) ActiveBookings(now time.Time, filter, query string) []Booking {
	result := make([]Booking, 0)
	phoneQuery := phoneSearch(query)
	for _, b := range s.Bookings {
		if b.Status != "confirmed" || (filter == "future" && b.StartAt.Before(now)) {
			continue
		}
		if query == "" || (phoneQuery != "" && strings.Contains(b.Phone, phoneQuery)) || slices.ContainsFunc([]string{b.Name, b.Email, b.Topic, b.Date}, func(value string) bool {
			return strings.Contains(strings.ToLower(value), query)
		}) {
			result = append(result, b)
		}
	}
	slices.SortFunc(result, func(a, b Booking) int {
		if order := a.StartAt.Compare(b.StartAt); order != 0 {
			return order
		}
		return strings.Compare(a.ID, b.ID)
	})
	return result
}

func ParseDate(s string) (time.Time, error) {
	d, err := time.Parse(DateLayout, s)
	if err != nil || len(s) != len(DateLayout) || d.Year() < 1 {
		return time.Time{}, Invalid("Укажите корректную дату в формате ГГГГ-ММ-ДД.")
	}
	return d, nil
}
func Today(now time.Time) time.Time {
	date, _ := ParseDate(now.In(Oslo).Format(DateLayout))
	return date
}
func Monday(date time.Time) time.Time { return date.AddDate(0, 0, -((int(date.Weekday()) + 6) % 7)) }

func LocalStart(date time.Time, value string) (time.Time, bool) {
	if !timePattern.MatchString(value) {
		return time.Time{}, false
	}
	hour, _ := strconv.Atoi(value[:2])
	minute, _ := strconv.Atoi(value[3:])
	y, m, d := date.Date()
	wall := time.Date(y, m, d, hour, minute, 0, 0, time.UTC)
	guess := time.Date(y, m, d, hour, minute, 0, 0, Oslo)
	_, before := guess.Add(-24 * time.Hour).Zone()
	_, after := guess.Add(24 * time.Hour).Zone()
	var match time.Time
	for _, offset := range []int{before, after} {
		candidate := wall.Add(-time.Duration(offset) * time.Second)
		local := candidate.In(Oslo)
		if local.Day() == d && local.Month() == m && local.Year() == y && local.Hour() == hour && local.Minute() == minute {
			if !match.IsZero() && match != candidate {
				return time.Time{}, false
			}
			match = candidate
		}
	}
	return match, !match.IsZero()
}

type Slot struct {
	Time      string    `json:"time"`
	Available bool      `json:"available"`
	StartAt   time.Time `json:"startAt"`
	EndAt     time.Time `json:"endAt"`
}
type Day struct {
	Date   string `json:"date"`
	Status string `json:"status"`
	Slots  []Slot `json:"slots"`
}

func Available(s *State, now, from, to time.Time) []Day {
	today := Today(now)
	last := today.AddDate(0, 0, 364)
	blocks := make(map[string]bool, len(s.Blocks))
	for _, b := range s.Blocks {
		if b.Active {
			blocks[b.Date] = true
		}
	}
	// Index confirmed intervals by each local day that they intersect.
	occupied := make(map[string][]Booking)
	for _, b := range s.Bookings {
		if b.Status != "confirmed" || !b.EndAt.After(now) {
			continue
		}
		d1 := b.StartAt.In(Oslo).Format(DateLayout)
		d2 := b.EndAt.Add(-time.Nanosecond).In(Oslo).Format(DateLayout)
		occupied[d1] = append(occupied[d1], b)
		if d1 != d2 {
			occupied[d2] = append(occupied[d2], b)
		}
	}
	days := make([]Day, 0, int(to.Sub(from)/(24*time.Hour))+1)
	for date := from; !date.After(to); date = date.AddDate(0, 0, 1) {
		key := date.Format(DateLayout)
		day := Day{Date: key, Status: "closed", Slots: []Slot{}}
		if date.Before(today) {
			day.Status = "past"
		}
		if day.Status == "past" || date.After(last) || blocks[key] {
			days = append(days, day)
			continue
		}
		eligible, free := 0, 0
		for _, slot := range s.Weekly[date.Weekday()] {
			start, valid := LocalStart(date, slot)
			if !valid {
				continue
			}
			end := start.Add(Duration)
			available := start.After(now)
			if available {
				eligible++
				lastDay := end.Add(-time.Nanosecond).In(Oslo).Format(DateLayout)
				overlaps := func(b Booking) bool { return start.Before(b.EndAt) && b.StartAt.Before(end) }
				available = !slices.ContainsFunc(occupied[key], overlaps)
				if available && lastDay != key {
					available = !slices.ContainsFunc(occupied[lastDay], overlaps)
				}
			}
			if available {
				free++
			}
			day.Slots = append(day.Slots, Slot{slot, available, start, end})
		}
		switch {
		case eligible == 0:
		case free == 0:
			day.Status = "busy"
		case free == eligible:
			day.Status = "free"
		default:
			day.Status = "partial"
		}
		days = append(days, day)
	}
	return days
}

func RandomToken(bytes int) string {
	p := make([]byte, bytes)
	rand.Read(p)
	return hex.EncodeToString(p)
}
func BookingID(secret, key string) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte("booking:v1:" + key))
	return hex.EncodeToString(mac.Sum(nil))
}
func PayloadHash(in BookingInput) string {
	data, _ := json.Marshal(in)
	h := sha256.Sum256(data)
	return hex.EncodeToString(h[:])
}
