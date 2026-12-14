package store

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/rand/v2"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"cloud.google.com/go/auth/credentials"
	"cloud.google.com/go/auth/httptransport"
	"ivankhm.com/kuruma-tutor/internal/domain"
)

const sheetsScope = "https://www.googleapis.com/auth/spreadsheets"
const Schema = "kuruma-v3"
const guardPrefix = "_KT_revision_"
const maxGuard = 2147483646
const gridStep = 1000

var errFenced = errors.New("spreadsheet writer fence advanced")
var errSchema = errors.New("spreadsheet schema or data invalid; run bootstrap on a dedicated private spreadsheet")
var headers = [][]string{
	{"schema", "writer_fence", "last_commit"},
	{"weekday", "times"},
	{"id", "date", "time", "start_utc", "end_utc", "name", "email", "topic", "note", "status", "created_utc", "cancelled_utc", "payload_sha256", "calendar_token", "phone", "lesson_mode", "lang"},
	{"date", "reason", "active", "updated_utc"},
	{"id", "booking_id", "kind", "status", "attempts", "next_utc", "updated_utc"},
}
var names = []string{"KT_Meta", "Weekly", "Bookings", "Blocks", "Outbox"}

const (
	meta = iota
	weekly
	bookings
	blocks
	outbox
)

type layout [5]int
type sheetsAPI struct {
	client *http.Client
	base   string
}
type fields map[string]any

type statusError struct{ Code int }

func (e statusError) Error() string { return "Google Sheets HTTP " + strconv.Itoa(e.Code) }

func googleClient(id string) (*sheetsAPI, error) {
	if len(id) < 10 || strings.ContainsAny(id, "/?# %") {
		return nil, errors.New("GOOGLE_SPREADSHEET_ID is required")
	}
	client, err := httptransport.NewClient(&httptransport.Options{
		DetectOpts: &credentials.DetectOptions{Scopes: []string{sheetsScope}},
	})
	if err != nil {
		return nil, errors.New("cannot load Google Sheets ADC for the service account")
	}
	client.Timeout = 10 * time.Second
	return &sheetsAPI{client: client, base: "https://sheets.googleapis.com/v4/spreadsheets/" + url.PathEscape(id)}, nil
}

func (s *sheetsAPI) request(ctx context.Context, method, path string, input, output any) error {
	var data []byte
	if input != nil {
		var err error
		data, err = json.Marshal(input)
		if err != nil {
			return err
		}
	}
	for attempt := 0; ; attempt++ {
		err := s.do(ctx, method, path, data, output)
		if err == nil || method != http.MethodGet || attempt >= 2 || !retryable(err) {
			return err
		}
		timer := time.NewTimer((150<<attempt)*time.Millisecond + time.Duration(rand.IntN(130))*time.Millisecond)
		select {
		case <-ctx.Done():
			timer.Stop()
			return ctx.Err()
		case <-timer.C:
		}
	}
}
func retryable(err error) bool {
	var status statusError
	if errors.As(err, &status) {
		return status.Code == 429 || status.Code >= 500
	}
	return true
}
func (s *sheetsAPI) do(ctx context.Context, method, path string, data []byte, output any) error {
	req, err := http.NewRequestWithContext(ctx, method, s.base+path, bytes.NewReader(data))
	if err != nil {
		return err
	}
	if data != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := s.client.Do(req)
	if err != nil {
		return errors.New("request to Google Sheets failed")
	}
	defer res.Body.Close()
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		io.Copy(io.Discard, io.LimitReader(res.Body, 8192))
		return statusError{res.StatusCode}
	}
	if output == nil {
		_, err = io.Copy(io.Discard, io.LimitReader(res.Body, 8192))
		return err
	}
	if err = json.NewDecoder(io.LimitReader(res.Body, 64<<20)).Decode(output); err != nil {
		return errors.New("invalid Google Sheets response")
	}
	return nil
}

type sheet struct {
	Properties struct {
		ID    int    `json:"sheetId"`
		Title string `json:"title"`
		Grid  struct {
			Columns int `json:"columnCount"`
		} `json:"gridProperties"`
	} `json:"properties"`
}

func (s *sheetsAPI) sheets(ctx context.Context) ([]sheet, error) {
	var r struct {
		Sheets []sheet `json:"sheets"`
	}
	err := s.request(ctx, http.MethodGet, "?fields=sheets(properties(sheetId,title,gridProperties(columnCount)))", nil, &r)
	return r.Sheets, err
}
func (s *sheetsAPI) layout(ctx context.Context) (layout, error) {
	var ids layout
	sheets, err := s.sheets(ctx)
	if err != nil {
		return ids, err
	}
	found := make(map[string]int)
	for _, item := range sheets {
		found[item.Properties.Title] = item.Properties.ID
	}
	for i, name := range names {
		var exists bool
		if ids[i], exists = found[name]; !exists {
			return ids, errSchema
		}
	}
	return ids, nil
}

func column(n int) string { return string(rune('A' + n - 1)) }
func (s *sheetsAPI) values(ctx context.Context, ranges []string) ([][][]string, error) {
	args := url.Values{"valueRenderOption": {"UNFORMATTED_VALUE"}, "ranges": ranges}
	var r struct {
		ValueRanges []struct {
			Values [][]string `json:"values"`
		} `json:"valueRanges"`
	}
	if err := s.request(ctx, http.MethodGet, "/values:batchGet?"+args.Encode(), nil, &r); err != nil {
		return nil, err
	}
	if len(r.ValueRanges) != len(ranges) {
		return nil, errSchema
	}
	result := make([][][]string, len(ranges))
	for i, item := range r.ValueRanges {
		result[i] = item.Values
	}
	return result, nil
}
func (s *sheetsAPI) marker(ctx context.Context) (int, string, error) {
	groups, err := s.values(ctx, []string{"KT_Meta!A2:C2"})
	if err != nil {
		return 0, "", err
	}
	return parseMarker(groups[0])
}
func parseMarker(rows [][]string) (int, string, error) {
	return parseSchemaMarker(rows, Schema)
}
func parseSchemaMarker(rows [][]string, expected string) (int, string, error) {
	if len(rows) != 1 || len(rows[0]) != 3 || rows[0][0] != expected {
		return 0, "", errSchema
	}
	id, err := strconv.Atoi(rows[0][1])
	if err != nil || id < 1 || id > maxGuard || !validHex(rows[0][2], 32) {
		return 0, "", errSchema
	}
	return id, rows[0][2], nil
}
func updateRow(sheet, row int, values []string) fields {
	cells := make([]fields, len(values))
	for i, value := range values {
		cells[i] = fields{"userEnteredValue": fields{"stringValue": value}}
	}
	return fields{"updateCells": fields{
		"start": fields{"sheetId": sheet, "rowIndex": row, "columnIndex": 0},
		"rows":  []fields{{"values": cells}}, "fields": "userEnteredValue",
	}}
}
func addSheet(id int, title string, cols, rows int, hidden bool) fields {
	properties := fields{"sheetId": id, "title": title, "gridProperties": fields{"rowCount": rows, "columnCount": cols}}
	if hidden {
		properties["hidden"] = true
	} else {
		properties["gridProperties"].(fields)["frozenRowCount"] = 1
	}
	return fields{"addSheet": fields{"properties": properties}}
}
func guardTitle(id int) string { return guardPrefix + strconv.Itoa(id) }
func (s *sheetsAPI) batch(ctx context.Context, req []fields) error {
	return s.request(ctx, http.MethodPost, ":batchUpdate", fields{"requests": req}, nil)
}

func (s *sheetsAPI) bootstrap(ctx context.Context) error {
	existing, err := s.sheets(ctx)
	if err != nil {
		return err
	}
	found := make(map[string]bool)
	used := make(map[int]bool)
	for _, item := range existing {
		if strings.HasPrefix(item.Properties.Title, guardPrefix) {
			found[guardPrefix] = true
		}
		found[item.Properties.Title] = true
		used[item.Properties.ID] = true
	}
	installed := 0
	for _, name := range names {
		if found[name] {
			installed++
		}
	}
	if installed == len(names) {
		ids, err := s.layout(ctx)
		if err != nil {
			return err
		}
		if err := s.upgradeBookingSchema(ctx, ids); err != nil {
			return err
		}
		_, err = s.load(ctx, ids)
		return err
	}
	if installed != 0 || found[guardPrefix] {
		return errSchema
	}
	guard := 1700000000
	// Begin above any existing ID in the reserved space so fence IDs are never reused.
	for id := range used {
		if id >= guard {
			guard = id + 1
		}
	}
	if guard >= maxGuard {
		return errSchema
	}
	var ids layout
	var req []fields
	for i, name := range names {
		id := i + 1
		for used[id] {
			id++
		}
		used[id] = true
		ids[i] = id
		req = append(req, addSheet(id, name, len(headers[i]), gridStep, false), updateRow(id, 0, headers[i]))
	}
	req = append(req, addSheet(guard, guardTitle(guard), 1, 1, true))
	req = append(req, updateRow(ids[meta], 1, []string{Schema, strconv.Itoa(guard), domain.RandomToken(16)}))
	for day, slots := range domain.DefaultWeekly() {
		req = append(req, updateRow(ids[weekly], day+1, []string{strconv.Itoa(day), strings.Join(slots, ",")}))
	}
	if err = s.batch(ctx, req); err != nil {
		// With a lost response the atomic bootstrap may already have succeeded.
		if ids, loadErr := s.layout(ctx); loadErr == nil {
			if _, loadErr = s.load(ctx, ids); loadErr == nil {
				return nil
			}
		}
	}
	return err
}

func (s *sheetsAPI) upgradeBookingSchema(ctx context.Context, ids layout) error {
	groups, err := s.values(ctx, []string{"KT_Meta!A2:C2"})
	if err != nil {
		return err
	}
	rows := groups[0]
	if _, _, err := parseMarker(rows); err == nil {
		return nil
	}
	for _, old := range []struct {
		schema  string
		columns int
	}{{"kuruma-v2", 16}, {"kuruma-v1", 14}} {
		if guard, _, err := parseSchemaMarker(rows, old.schema); err == nil {
			return s.migrateBookingColumns(ctx, ids, guard, old.columns)
		}
	}
	return errSchema
}

func (s *sheetsAPI) migrateBookingColumns(ctx context.Context, ids layout, guard, oldColumns int) error {
	existing, err := s.sheets(ctx)
	if err != nil {
		return err
	}
	var cols int
	for _, item := range existing {
		if item.Properties.ID == ids[bookings] {
			cols = item.Properties.Grid.Columns
			break
		}
	}
	if guard >= maxGuard || cols < oldColumns {
		return errSchema
	}
	width := len(headers[bookings])
	ranges := []string{"Bookings!A1:" + column(oldColumns) + "1"}
	if cols > oldColumns {
		ranges = append(ranges, "Bookings!"+column(oldColumns+1)+":"+column(min(width, cols)))
	}
	rows, err := s.values(ctx, ranges)
	if err != nil {
		return err
	}
	if len(rows[0]) != 1 || !slices.Equal(rows[0][0], headers[bookings][:oldColumns]) || (len(rows) > 1 && len(rows[1]) > 0) {
		// Another writer may have completed the migration after we read the marker.
		if _, _, err := s.marker(ctx); err == nil {
			return nil
		}
		return errSchema
	}
	req := guardRequests(ids, guard, version{guard: guard + 1, token: domain.RandomToken(16)})
	if cols < width {
		req = append(req, fields{"updateSheetProperties": fields{
			"properties": fields{"sheetId": ids[bookings], "gridProperties": fields{"columnCount": width}},
			"fields":     "gridProperties.columnCount",
		}})
	}
	req = append(req, updateRow(ids[bookings], 0, headers[bookings]))
	writeErr := s.batch(ctx, req)
	if _, err = s.load(ctx, ids); err != nil && writeErr != nil {
		return writeErr
	}
	return err
}

func guardRequests(ids layout, oldGuard int, next version) []fields {
	// duplicateSheet requires the previous sheet to exist. After the same atomic
	// batch deletes it, a delayed write or retry based on that ID cannot execute.
	return []fields{
		{"duplicateSheet": fields{"sourceSheetId": oldGuard, "newSheetId": next.guard, "newSheetName": guardTitle(next.guard)}},
		{"updateSheetProperties": fields{"properties": fields{"sheetId": next.guard, "hidden": true}, "fields": "hidden"}},
		{"deleteSheet": fields{"sheetId": oldGuard}},
		updateRow(ids[meta], 1, []string{Schema, strconv.Itoa(next.guard), next.token}),
	}
}

func (s *sheetsAPI) write(ctx context.Context, ids layout, tx *transaction) error {
	old, next := tx.before, tx.after
	req := guardRequests(ids, old.guard, next)
	for i, w := range next.state.Weekly {
		newValue := strings.Join(w, ",")
		if newValue != strings.Join(old.state.Weekly[i], ",") {
			req = append(req, updateRow(ids[weekly], i+1, []string{strconv.Itoa(i), newValue}))
		}
	}
	req = appendChanges(req, ids[bookings], old.state.Bookings, next.state.Bookings, bookingRow)
	req = appendChanges(req, ids[blocks], old.state.Blocks, next.state.Blocks, blockRow)
	req = appendChanges(req, ids[outbox], old.state.Events, next.state.Events, eventRow)
	return s.batch(ctx, req)
}

func appendChanges[T comparable](req []fields, id int, old, next []T, row func(T) []string) []fields {
	for i, value := range next {
		if i < len(old) && old[i] == value {
			continue
		}
		if i >= len(old) && (i+1)%gridStep == 0 {
			req = append(req, fields{"appendDimension": fields{"sheetId": id, "dimension": "ROWS", "length": gridStep}})
		}
		req = append(req, updateRow(id, i+1, row(value)))
	}
	return req
}

func (s *sheetsAPI) load(ctx context.Context, ids layout) (version, error) {
	ranges := make([]string, len(names))
	for i, name := range names {
		ranges[i] = name + "!A:" + column(len(headers[i]))
	}
	groups, err := s.values(ctx, ranges)
	if err != nil {
		return version{}, err
	}
	result, err := parseState(groups)
	if err != nil {
		return version{}, err
	}
	// The marker is read again to detect a commit during the range snapshot.
	guard, token, err := s.marker(ctx)
	if err != nil {
		return version{}, err
	}
	if result.guard != guard || result.token != token {
		return version{}, errFenced
	}
	sheets, err := s.sheets(ctx)
	if err != nil {
		return version{}, err
	}
	for _, sheet := range sheets {
		if sheet.Properties.ID == result.guard && sheet.Properties.Title == guardTitle(result.guard) {
			return result, nil
		}
	}
	return version{}, fmt.Errorf("%w: missing revision", errSchema)
}
