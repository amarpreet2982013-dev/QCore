# Contributing to QCore

Thank you for your interest in QCore. Contributions from developers,
researchers, students, and quantum-computing enthusiasts are welcome.

QCore is a standalone software quantum simulation library written primarily in
JavaScript, with an optional Python/JAX bridge. It is a software simulator, not
a quantum computer or hardware execution platform.

## Ways to contribute

Contributions can include:

- bug fixes and regression tests;
- state-vector, density-matrix, stabilizer, or sparse-engine improvements;
- new quantum gates and operations supported by the existing QuantumIR
  conventions;
- mathematical correctness tests based on independent analytical
  expectations;
- performance optimisations with reproducible measurements;
- documentation and usage examples;
- benchmark and reproducibility work;
- optional Python/JAX bridge improvements;
- compiler, language-adapter, debugger, and noise-model work.

Keep changes focused. A change that affects a simulator engine, public API,
compiler, or numerical convention should include tests that explain the
expected behavior.

## Development environment

### Prerequisites

- Node.js 20 or newer.
- Python 3 for the optional Python/JAX bridge.
- `pytest` for Python tests.
- `pip` for optional Python dependencies.

The native JavaScript engines use Node.js built-ins and have no third-party npm
runtime dependency.

### Repository setup

The QCore repository is located at `../QCore` relative to this `aaaa/`
directory. The following commands assume the current directory is `aaaa/`.

```bash
cd ../QCore
npm install
```

`npm install` is optional for direct source use because the native engines have
no third-party npm runtime dependency. It is useful for installing the package
as a local dependency and for normal package workflows.

No environment-variable configuration is currently documented or required by
the repository.

### Optional Python/JAX setup

From the QCore repository root, install the core optional bridge dependencies:

```bash
python3 -m pip install -r requirements.txt
```

The core requirements are:

- `jax>=0.4.20`
- `numpy>=1.26.0`
- `scipy>=1.12.0`

From the QCore repository root, install the Python test runner separately:

```bash
python3 -m pip install pytest
```

Optional Google Quantum AI integrations are listed separately in the QCore
repository root:

```bash
python3 -m pip install -r requirements-optional.txt
```

These optional packages are:

- `cirq>=1.4.0`
- `qsimcirq>=0.18.0`
- `openfermion>=1.6.0`
- `qualtran>=0.4.0`

Do not install optional framework packages unless the contribution needs them.

## Repository structure

The repository is organized around these areas:

| Path | Purpose |
|---|---|
| `../QCore/src/index.js` | Public CommonJS entry point |
| `../QCore/src/simulator/` | Four native engines, registry, debugger, and noise modules |
| `../QCore/src/backend/src/compiler/` | Silq compiler and compiler passes |
| `../QCore/src/backend/src/languages/` | Language registry and adapters |
| `../QCore/src/backend/src/frameworks/` | JavaScript framework bridge/adapters |
| `../QCore/src/backend/python/` | JSON-lines Python bridge and JAX implementation |
| `../QCore/tests/math/` | Simulator, noise, checkpoint, sparse, and mathematical tests |
| `../QCore/tests/compiler/` | Compiler and pass tests |
| `../QCore/tests/debugger_service.test.js` | Debugger service tests |
| `../QCore/tests/test_jax_bridge.py` | Python/JAX bridge tests |
| `../QCore/MATHEMATICAL_PROOFS/` | Numerical validation evidence |
| `../QCore/BENCHMARK_PROOFS/` | Benchmark evidence and raw results |
| `../QCore/OPTIMISATION_PROOFS/` | Optimisation 001 report and results |

The native JavaScript source uses CommonJS modules. Existing JavaScript
conventions include `"use strict"`, four-space indentation, semicolons,
descriptive class and method names, and explicit validation errors. Python
files use standard four-space indentation and clear type hints where already
present.

This repository does not contain a TypeScript source tree. Follow the existing
JavaScript and Python conventions rather than introducing a new language or
build tool.

## Development workflow

No repository-specific branch or pull-request policy is documented. The
following is a standard suggested workflow, not an invented project policy.

1. Fork the repository and clone your fork.
2. Create a focused feature branch:

   ```bash
   git switch -c fix/<short-description>
   ```

3. Make the smallest coherent change that addresses the issue.
4. Add or update tests in the relevant existing test file.
5. Run the relevant targeted test command.
6. Run the full JavaScript and Python suites when the change could affect shared
   behavior.
7. Review the diff for unrelated changes, local paths, caches, and secrets.
8. Push your branch and submit a pull request with the required information
   described below.

Do not commit or push generated caches, virtual environments, local machine
paths, test artifacts, or dependencies.

## Coding standards

- Follow existing JavaScript and Python conventions.
- Keep changes focused, readable, and narrowly scoped.
- Preserve public API compatibility where possible.
- Avoid unnecessary dependencies and new build tools.
- Prefer existing helpers, error classes, and validation patterns.
- Keep simulator representations and qubit-order conventions consistent.
- Document meaningful behavior changes in the relevant existing documentation.
- Do not silently change numerical conventions or expected results.
- Surface invalid input with descriptive errors.
- Avoid broad exception handling or success-shaped fallback behavior.
- Do not add renderer, IPC, AI-provider, or application-only code to the
  simulator core.

The repository has no formatter or linter script in `package.json`. Do not
claim formatter or linter checks that are not configured.

## Quantum simulator correctness

Simulator changes require evidence beyond a single happy-path test.

### Required checks

Where relevant, tests should verify:

- normalization of state vectors or density matrices;
- Born-rule probabilities and shot totals;
- measurement collapse and reset behavior;
- invalid input and unsupported operation errors;
- edge cases such as zero probability, empty circuits, and boundary values;
- density-matrix trace, Hermiticity, purity, and positive-semidefinite
  properties;
- noise-channel completeness and channel behavior;
- checkpoint/restore equivalence and RNG state;
- engine limits and resource-budget errors;
- deterministic behavior for a fixed seed.

Use numerical tolerances appropriate to Float64 arithmetic. Do not change
expected results merely to make a test pass.

### Independent expectations

When introducing or correcting scientific behavior:

- derive expected values independently where practical;
- state the convention used for qubit ordering and gate matrices;
- compare against analytical expectations or an independent reference;
- disclose any differences from external simulators;
- preserve the repository's existing convention unless the change explicitly
  corrects a documented convention.

QCore uses qubit 0 as the least-significant bit and prints basis strings with
the most-significant qubit first. External simulator conventions may require
explicit mapping.

The repository's mathematical evidence is numerical validation. It is not a
formal proof of the entire simulator.

## Performance contributions

Performance changes must include reproducible evidence.

Record:

- hardware and operating system;
- Node.js and Python versions;
- QCore settings such as `maxQubits`, memory budget, and seed;
- circuit workload and operation count;
- shots and repetition count;
- warm-up behavior and how the median or other statistic was calculated;
- original and modified timings;
- correctness checks for the same workload.

Compare equivalent workloads and equivalent simulator settings. Do not claim a
performance improvement based only on a microbenchmark when end-to-end
`runIR(...)` behavior is the relevant metric.

Performance claims must not omit failures, skipped cases, unsupported
combinations, or environment-specific limitations.

## Validation commands

Run the commands from the QCore repository root. From `aaaa/`, begin with:

```bash
cd ../QCore
```

### Full JavaScript suite

```bash
npm test
```

This executes:

```bash
node --test tests/*.test.js tests/compiler/*.test.js tests/math/*.test.js
```

### Full Python/JAX suite

```bash
npm run test:python
```

This executes:

```bash
python3 -m pytest tests/test_jax_bridge.py -v
```

### Both suites

```bash
npm run test:all
```

### Targeted JavaScript tests

For a focused change, run the relevant file directly:

```bash
node --test tests/math/density-matrix.test.js
node --test tests/math/stabilizer.test.js
node --test tests/math/sparse.test.js
node --test tests/math/noise-models.test.js
node --test tests/math/checkpoint.test.js
node --test tests/debugger_service.test.js
```

The exact test file should match the component changed.

### Public API smoke check

```bash
node -e "const qcore = require('./'); console.log(Object.keys(qcore).sort())"
```

This command checks that the package entry point loads. It does not replace
the full test suite.

## Pull request requirements

A pull request should:

- explain the problem and the proposed solution;
- list modified components;
- describe any API or numerical-convention changes;
- include relevant test commands and actual results;
- include a minimal reproducible example for bug fixes;
- disclose known limitations or unsupported cases;
- include benchmark evidence for performance claims;
- link to supporting scientific references when introducing a new method;
- avoid claiming formal certification or hardware execution.

If the change affects proof reports or benchmark evidence, preserve existing
raw results and clearly distinguish new measurements from prior evidence.

## Bug reports and feature requests

For a reproducible bug report, include:

- a minimal example;
- the exact command or API call;
- expected behavior;
- actual behavior;
- Node.js and Python versions;
- operating system and architecture;
- relevant QCore options, seed, qubit count, and shots;
- complete error text;
- whether the issue reproduces with the current repository.

Do not include secrets, credentials, personal data, or unnecessary personal
information.

For a feature request, explain:

- the use case;
- the expected API or behavior;
- relevant simulator-engine limitations;
- whether the feature is compatible with existing QuantumIR conventions;
- any numerical or performance tradeoffs.

## Research and scientific integrity

- Distinguish tested results from theoretical expectations.
- Do not describe numerical validation as a formal proof.
- Do not claim certification, IBM endorsement, or institutional endorsement.
- Preserve raw results and reproducibility details.
- Explain conventions and mappings when comparing external simulators.
- Cite relevant research when introducing a scientific method.
- Never alter expected results to make a test pass.
- Report failures, skipped cases, unsupported combinations, and incomplete
  comparisons.

The repository's current evidence is technical and reproducibility-focused.
External independent academic review has not been obtained.

## Code of conduct

QCore contributions should be respectful, inclusive, constructive, and
focused on the work.

No Code of Conduct file or enforcement policy currently exists in the
repository. Maintainers should approve and add a separate Code of Conduct
before claiming an enforcement process. Until then, do not imply that a
formal enforcement procedure exists.

## License

QCore is licensed under the Apache License, Version 2.0. See:

- [`LICENSE`](../QCore/LICENSE)
- [`NOTICE`](../QCore/NOTICE)

Contributions are subject to the repository's applicable licensing terms.
This guide does not create a contributor agreement, copyright transfer, or
any additional contributor-license agreement.

## References

- [QCore README](../QCore/README.md)
- [Architecture](../QCore/docs/ARCHITECTURE.md)
- [API](../QCore/docs/API.md)
- [Known limitations](../QCore/docs/LIMITATIONS.md)
- [Mathematical methodology](../QCore/MATHEMATICAL_PROOFS/METHODOLOGY.md)
- [Benchmark methodology](../QCore/BENCHMARK_PROOFS/METHODOLOGY.md)
- [Optimisation 001 report](../QCore/OPTIMISATION_PROOFS/OPTIMISATION_001_REPORT.md)
