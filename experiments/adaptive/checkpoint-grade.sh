#!/bin/sh
# Run inside the pinned grader only. The host supplies two bounded base64 lines.
set -eu
test "$(id -u)" = 65534
test "$(ls /sys/class/net)" = lo
test "$(cat /sys/fs/cgroup/memory.max)" = 1258291200
test "$(cat /sys/fs/cgroup/pids.max)" = 128
test "$(cat /sys/fs/cgroup/cpu.max)" = "200000 100000"
grep -Eq '^NoNewPrivs:[[:space:]]+1$' /proc/self/status
grep -Eq '^CapEff:[[:space:]]+0+$' /proc/self/status
grep -Eq '^Seccomp:[[:space:]]+2$' /proc/self/status
test ! -e /var/run/docker.sock
test ! -e /root/.claude
mkdir /tmp/checkpoint
cd /tmp/checkpoint
IFS= read -r source64
IFS= read -r checks64
printf %s "$source64" | base64 -d >solution.go
printf %s "$checks64" | base64 -d >solution_test.go
exec go test -race -count=1 -timeout=10s -json solution.go solution_test.go
