// Public development tasks. Each string is a complete Go file in package checkpoint.
export const checkpointCases = [
  {
    id: 'counter',
    prompt: 'Implement the zero-value-ready Counter. Add must add delta and Value must return the current total. All calls may run concurrently. Keep the exported API and use only the Go standard library.',
    starter: `package checkpoint

import "sync"

type Counter struct {
    mu sync.Mutex
    total int
}

func (c *Counter) Add(delta int) {
    c.mu.Lock()
    defer c.mu.Unlock()
    c.total++
}

func (c *Counter) Value() int {
    c.mu.Lock()
    defer c.mu.Unlock()
    return c.total
}
`,
    reference: `package checkpoint

import "sync"

type Counter struct {
    mu sync.Mutex
    total int
}

func (c *Counter) Add(delta int) {
    c.mu.Lock()
    defer c.mu.Unlock()
    c.total += delta
}

func (c *Counter) Value() int {
    c.mu.Lock()
    defer c.mu.Unlock()
    return c.total
}
`,
    checks: `package checkpoint

import (
    "sync"
    "testing"
)

func TestCounterConcurrentDeltas(t *testing.T) {
    var c Counter
    if got := c.Value(); got != 0 { t.Fatalf("zero value: %d", got) }
    var wg sync.WaitGroup
    for i := 0; i < 12; i++ {
        wg.Add(1)
        go func() {
            defer wg.Done()
            for j := 0; j < 100; j++ { c.Add(2); _ = c.Value() }
        }()
    }
    wg.Wait()
    c.Add(-7)
    if got := c.Value(); got != 2393 { t.Fatalf("total: got %d, want 2393", got) }
}
`,
  },
  {
    id: 'parse-limit',
    prompt: 'Implement ParseLimit. Accept only a nonempty sequence of ASCII digits whose value is between 0 and 100 inclusive. On any invalid input return zero and an error matching ErrLimit with errors.Is. Do not trim whitespace or accept signs.',
    starter: `package checkpoint

import (
    "errors"
    "strconv"
)

var ErrLimit = errors.New("invalid limit")

func ParseLimit(s string) (int, error) {
    return strconv.Atoi(s)
}
`,
    reference: `package checkpoint

import (
    "errors"
    "strconv"
)

var ErrLimit = errors.New("invalid limit")

func ParseLimit(s string) (int, error) {
    if s == "" { return 0, ErrLimit }
    for _, c := range s {
        if c < '0' || c > '9' { return 0, ErrLimit }
    }
    n, err := strconv.Atoi(s)
    if err != nil || n > 100 { return 0, ErrLimit }
    return n, nil
}
`,
    checks: `package checkpoint

import (
    "errors"
    "testing"
)

func TestParseLimitBoundaries(t *testing.T) {
    for _, tc := range []struct{ input string; want int }{{"0", 0}, {"0005", 5}, {"100", 100}} {
        got, err := ParseLimit(tc.input)
        if err != nil || got != tc.want { t.Errorf("%q: got %d, %v", tc.input, got, err) }
    }
    for _, input := range []string{"", "101", "-1", "+1", " 1", "1 ", "1.0", "１２", "999999999999999999999999999999"} {
        got, err := ParseLimit(input)
        if got != 0 || !errors.Is(err, ErrLimit) { t.Errorf("%q: got %d, %v", input, got, err) }
    }
}
`,
  },
  {
    id: 'retry',
    prompt: 'Implement Retry. If attempts is less than one, return ErrAttempts without calling fn. Otherwise call fn at most attempts times, stop at the first nil, and return nil on success or the last error unchanged on exhaustion. Do not sleep.',
    starter: `package checkpoint

import "errors"

var ErrAttempts = errors.New("invalid attempts")

func Retry(attempts int, fn func() error) error {
    if attempts < 1 { return ErrAttempts }
    return fn()
}
`,
    reference: `package checkpoint

import "errors"

var ErrAttempts = errors.New("invalid attempts")

func Retry(attempts int, fn func() error) error {
    if attempts < 1 { return ErrAttempts }
    var err error
    for i := 0; i < attempts; i++ {
        err = fn()
        if err == nil { return nil }
    }
    return err
}
`,
    checks: `package checkpoint

import (
    "errors"
    "testing"
)

func TestRetryRecoveryAndExhaustion(t *testing.T) {
    calls := 0
    transient := errors.New("transient")
    if err := Retry(0, func() error { calls++; return nil }); !errors.Is(err, ErrAttempts) || calls != 0 {
        t.Fatalf("invalid: %v, calls %d", err, calls)
    }
    err := Retry(5, func() error { calls++; if calls < 3 { return transient }; return nil })
    if err != nil || calls != 3 { t.Fatalf("recovery: %v, calls %d", err, calls) }
    calls = 0
    last := errors.New("last")
    err = Retry(2, func() error { calls++; if calls == 1 { return transient }; return last })
    if err != last || calls != 2 { t.Fatalf("exhaustion: %v, calls %d", err, calls) }
}
`,
  },
  {
    id: 'report',
    prompt: 'Implement Report. Sort keys in ascending Go string order. For each key append key, an equals sign, its signed base-10 integer value, and a newline. Return an empty string for nil or empty maps. Do not add a header.',
    starter: `package checkpoint

import "fmt"

func Report(values map[string]int) string {
    out := ""
    for key, value := range values { out += fmt.Sprintf("%s:%d\\n", key, value) }
    return out
}
`,
    reference: `package checkpoint

import (
    "fmt"
    "sort"
    "strings"
)

func Report(values map[string]int) string {
    keys := make([]string, 0, len(values))
    for key := range values { keys = append(keys, key) }
    sort.Strings(keys)
    var out strings.Builder
    for _, key := range keys { fmt.Fprintf(&out, "%s=%d\\n", key, values[key]) }
    return out.String()
}
`,
    checks: `package checkpoint

import "testing"

func TestReportExactBytes(t *testing.T) {
    if got := Report(nil); got != "" { t.Fatalf("nil: %q", got) }
    if got := Report(map[string]int{}); got != "" { t.Fatalf("empty: %q", got) }
    values := map[string]int{"beta": -2, "a": 0, "A": 17}
    const want = "A=17\\na=0\\nbeta=-2\\n"
    for i := 0; i < 10; i++ {
        if got := Report(values); got != want { t.Fatalf("got %q, want %q", got, want) }
    }
}
`,
  },
];
