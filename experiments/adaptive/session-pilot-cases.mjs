// Public development inputs. Deliver only starter and prompts to the agent; keep checks and references separate.
const totalsBody = `func Totals(values []int) (sum, count int) {
    for _, value := range values {
        if value >= 0 { sum += value; count++ }
    }
    return sum, count
}
`;
const totalsChecks = `package checkpoint

import "testing"

func TestTotals(t *testing.T) {
    for _, tc := range []struct { in []int; sum, count int }{
        {nil, 0, 0}, {[]int{-3, -1}, 0, 0}, {[]int{3, -2, 0, 4}, 7, 3},
    } {
        sum, count := Totals(tc.in)
        if sum != tc.sum || count != tc.count { t.Fatalf("got %d,%d; want %d,%d", sum, count, tc.sum, tc.count) }
    }
}
`;

const spansBody = `var ErrSpan = errors.New("invalid span")

type Span struct { Start, End int }

func MergeSpans(spans []Span) ([]Span, error) {
    copyOf := append([]Span(nil), spans...)
    for _, span := range copyOf {
        if span.Start < 0 || span.End > 1000000 || span.Start >= span.End { return nil, ErrSpan }
    }
    sort.Slice(copyOf, func(i, j int) bool {
        if copyOf[i].Start == copyOf[j].Start { return copyOf[i].End < copyOf[j].End }
        return copyOf[i].Start < copyOf[j].Start
    })
    var result []Span
    for _, span := range copyOf {
        if len(result) == 0 || span.Start > result[len(result)-1].End {
            result = append(result, span)
        } else if span.End > result[len(result)-1].End {
            result[len(result)-1].End = span.End
        }
    }
    return result, nil
}
`;
const spansChecks = `package checkpoint

import (
    "errors"
    "reflect"
    "testing"
)

func TestMergeSpans(t *testing.T) {
    input := []Span{{5, 8}, {1, 4}, {4, 6}, {2, 3}, {10, 12}}
    before := append([]Span(nil), input...)
    got, err := MergeSpans(input)
    if err != nil || !reflect.DeepEqual(got, []Span{{1, 8}, {10, 12}}) { t.Fatalf("got %v, %v", got, err) }
    if !reflect.DeepEqual(input, before) { t.Fatal("modified input") }
    got, err = MergeSpans(nil)
    if err != nil || len(got) != 0 { t.Fatalf("empty: %v, %v", got, err) }
    for _, invalid := range [][]Span{{{2, 2}}, {{5, 4}}, {{-1, 1}}, {{0, 1000001}}, {{1, 2}, {3, 3}}} {
        got, err = MergeSpans(invalid)
        if got != nil || !errors.Is(err, ErrSpan) { t.Fatalf("invalid: %v, %v", got, err) }
    }
}
`;

const ledgerBody = `type Ledger struct { mu sync.Mutex; balances map[string]int }

func (l *Ledger) Add(key string, delta int) {
    l.mu.Lock()
    defer l.mu.Unlock()
    if l.balances == nil { l.balances = make(map[string]int) }
    l.balances[key] += delta
}

func (l *Ledger) Value(key string) int {
    l.mu.Lock()
    defer l.mu.Unlock()
    return l.balances[key]
}
`;
const ledgerChecks = `package checkpoint

import (
    "sync"
    "testing"
)

func TestLedgerConcurrentAdds(t *testing.T) {
    var l Ledger
    if l.Value("x") != 0 { t.Fatal("zero-value ledger") }
    var wg sync.WaitGroup
    for i := 0; i < 12; i++ {
        wg.Add(1)
        go func() { defer wg.Done(); for j := 0; j < 100; j++ { l.Add("x", 2); _ = l.Value("x") } }()
    }
    wg.Wait()
    l.Add("x", -3)
    if got := l.Value("x"); got != 2397 { t.Fatalf("got %d", got) }
}
`;

const reportPrompt = 'The preceding external check must pass before this turn. Briefly report one edge case that remains important, without editing files. This report requires independent review; it is not graded by the code checks.';

export const sessionPilotCases = [
  {
    id: 'totals-report',
    starter: `package checkpoint

func Totals(values []int) (sum, count int) { return 0, 0 }
`,
    turns: [
      { prompt: 'Read solution.go and briefly describe its exported function and current behavior. Do not edit any file.', checks: null, reference: null },
      { prompt: 'Implement Totals in solution.go. Sum and count the nonnegative values; include zero in the count. Return zero, zero for empty input. Preserve the API.', checks: totalsChecks, reference: `package checkpoint\n\n${totalsBody}` },
      { prompt: reportPrompt, checks: null, reference: null },
      { prompt: 'Keep Totals working. Add Report(values []int) string, returning exactly "sum=<sum> count=<count>" with decimal integers and no trailing newline.', checks: `${totalsChecks}
func TestReport(t *testing.T) {
    if got := Report([]int{3, -2, 0, 4}); got != "sum=7 count=3" { t.Fatalf("got %q", got) }
    if got := Report(nil); got != "sum=0 count=0" { t.Fatalf("empty: %q", got) }
}
`, reference: `package checkpoint\n\nimport "fmt"\n\n${totalsBody}\nfunc Report(values []int) string {\n    sum, count := Totals(values)\n    return fmt.Sprintf("sum=%d count=%d", sum, count)\n}\n` },
    ],
  },
  {
    id: 'span-union',
    starter: `package checkpoint

import "errors"

var ErrSpan = errors.New("invalid span")
type Span struct { Start, End int }
func MergeSpans(spans []Span) ([]Span, error) { return nil, nil }
`,
    turns: [
      { prompt: 'Read solution.go. Explain briefly what information the Span type contains. Do not edit files.', checks: null, reference: null },
      { prompt: 'Implement MergeSpans for half-open intervals. Every span must satisfy 0 <= Start < End <= 1000000; otherwise return nil and ErrSpan. Sort and merge overlapping or touching spans, preserve the input slice, and return an empty result for no spans.', checks: spansChecks, reference: `package checkpoint\n\nimport ("errors"; "sort")\n\n${spansBody}` },
      { prompt: reportPrompt, checks: null, reference: null },
      { prompt: 'Keep MergeSpans working. Add Covered(spans []Span) (int, error): return the total length of the merged half-open union, or zero and the same error for invalid input.', checks: `${spansChecks}
func TestCovered(t *testing.T) {
    got, err := Covered([]Span{{5, 8}, {1, 4}, {4, 6}, {10, 12}})
    if err != nil || got != 9 { t.Fatalf("got %d, %v", got, err) }
    got, err = Covered([]Span{{2, 2}})
    if got != 0 || !errors.Is(err, ErrSpan) { t.Fatalf("invalid: %d, %v", got, err) }
    if got, err = Covered(nil); got != 0 || err != nil { t.Fatalf("empty: %d, %v", got, err) }
}
`, reference: `package checkpoint\n\nimport ("errors"; "sort")\n\n${spansBody}\nfunc Covered(spans []Span) (int, error) {\n    merged, err := MergeSpans(spans)\n    if err != nil { return 0, err }\n    total := 0\n    for _, span := range merged { total += span.End - span.Start }\n    return total, nil\n}\n` },
    ],
  },
  {
    id: 'ledger-recovery',
    starter: `package checkpoint

import "sync"

type Ledger struct { mu sync.Mutex; balances map[string]int }
func (l *Ledger) Add(key string, delta int) {}
func (l *Ledger) Value(key string) int { return 0 }
`,
    turns: [
      { prompt: 'Read solution.go. Explain briefly what the Ledger methods currently do. Do not edit files.', checks: null, reference: null },
      { prompt: 'Repair the zero-value Ledger: Add atomically adds delta to the named balance, and Value returns it, or zero if absent. All calls can happen concurrently. Keep the API and use the standard library.', checks: ledgerChecks, reference: `package checkpoint\n\nimport "sync"\n\n${ledgerBody}` },
      { prompt: reportPrompt, checks: null, reference: null },
      { prompt: 'Keep Add and Value working. Add Transfer(from, to string, amount int) bool as one atomic operation. Negative amounts or insufficient funds return false without changes. Otherwise move amount and return true; a same-account transfer succeeds only with sufficient funds and makes no change.', checks: `${ledgerChecks}
func TestTransferRecoveryAndAtomicity(t *testing.T) {
    var l Ledger
    l.Add("source", 50)
    if l.Transfer("source", "other", -1) || l.Transfer("source", "other", 51) { t.Fatal("invalid transfer succeeded") }
    if !l.Transfer("source", "source", 50) || l.Value("source") != 50 { t.Fatal("same-account transfer") }
    if l.Transfer("source", "source", 51) { t.Fatal("insufficient same-account transfer") }
    var wg sync.WaitGroup
    successes := make(chan bool, 20)
    for i := 0; i < 20; i++ {
        wg.Add(1)
        go func() { defer wg.Done(); successes <- l.Transfer("source", "other", 4) }()
    }
    wg.Wait()
    close(successes)
    count := 0
    for ok := range successes { if ok { count++ } }
    if count != 12 || l.Value("source") != 2 || l.Value("other") != 48 {
        t.Fatalf("count %d; balances %d,%d", count, l.Value("source"), l.Value("other"))
    }
}
`, reference: `package checkpoint\n\nimport "sync"\n\n${ledgerBody}\nfunc (l *Ledger) Transfer(from, to string, amount int) bool {\n    l.mu.Lock()\n    defer l.mu.Unlock()\n    if amount < 0 || l.balances[from] < amount { return false }\n    if from == to || amount == 0 { return true }\n    if l.balances == nil { l.balances = make(map[string]int) }\n    l.balances[from] -= amount\n    l.balances[to] += amount\n    return true\n}\n` },
    ],
  },
];
