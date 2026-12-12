---
__default__: patch
---

A child process that a test forks now runs on the test's headless display and session bus instead of starting its own, so its windows and D-Bus names reach the test.
