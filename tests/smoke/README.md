# Smoke tests: the deterministic layer

Deterministic smoke tests, in **test mode**, for the Gardener alone, in a Gardener-only garden.
Process packages that extend the Gardener cover their own composed gardens.

## How test mode works

- **The garden** is installed from the packed tarballs.
- **Fake programs.** Fake `git`, `gh` and `npm` (`shim.cjs`) sit first on `PATH`. Each call is
  recorded in a JSON log and answered from a canned table. Nothing is executed.
- **Snapshots.** A file snapshot taken before and after proves that nothing changed outside the
  expected paths.

## What it covers

- install and `doctor`;
- the Gardener's own answers;
- routing a review request;
- the `add` consent gate and the no-access path;
- asking the person through Publisher;
- unattended runs, which park questions and never ask;
- evidence-based acceptance.

## Run it

The CI `composition` job runs these on every pull request. To run them locally:

```
SMOKE_TARBALLS=<dir with the packed tarballs> node --test "tests/smoke/*.test.cjs"
```

Without `SMOKE_TARBALLS` the tests are skipped. These files are not in the npm package; the
pack test checks that.
