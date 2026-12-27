# QCore

<p align="center">
  <img alt="Node.js 20 or newer" src="https://img.shields.io/badge/node-%3E%3D20-339933">
  <img alt="License Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-blue">
  <img alt="Project status experimental" src="https://img.shields.io/badge/status-experimental-orange">
</p>

**QCore is a standalone software quantum simulation library for JavaScript
and optional Python/JAX workflows.**

It provides reusable state-vector, density-matrix, stabilizer, and sparse
state-vector engines, a common engine registry, QuantumIR execution,
compiler/language adapters, debugger support, noise channels, checkpointing,
and optional JAX integration.

QCore is a **software simulator**. It does not execute circuits on quantum
hardware and does not provide a real-time quantum computer interface.

> **Status:** Experimental / beta. The repository is suitable for
> technical evaluation and reproducible software experiments, but it has not
> received external independent academic review and does not claim formal
> certification or institutional endorsement.

## Contents

- [Overview](#overview)
- [Key capabilities](#key-capabilities)
- [Simulation engines](#simulation-engines)
- [Architecture](#architecture)
- [Installation](#installation)
- [Quick start](#quick-start)
- [API overview](#api-overview)
- [Testing](#testing)
- [Numerical and mathematical validation](#numerical-and-mathematical-validation)
- [Cross-simulator evidence](#cross-simulator-evidence)
- [Performance](#performance)
- [Optimisation 001](#optimisation-001)
- [Known limitations](#known-limitations)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [License and acknowledgements](#license-and-acknowledgements)

## Overview

QCore separates the quantum simulation core from the QStudio desktop
application. The repository exposes a native JavaScript API and keeps optional
Python/JAX functionality separate from the core engines.

The project addresses the need for a reusable, inspectable software simulator
with:

- multiple simulation representations;
- a shared QuantumIR execution format;
- deterministic seeded execution;
- checkpoint and restore support;
- compiler and language adapters;
- debugger/session support;
- noise and trajectory simulation;
- optional differentiable JAX workflows.

The native JavaScript engines use Node.js built-ins and have no third-party npm
runtime dependency.

## Key capabilities

- Execute compiled QuantumIR through `runIR(...)`.
- Compile source for Silq, OpenQASM 2, OpenQASM 3, Q#, and Quil.
- Apply the built-in gate and operation set.
- Calculate Born-rule probabilities and sample shots.
- Support mid-circuit measurement, reset, and classical control where
  implemented.
- Model bit-flip, phase-flip, depolarizing, and amplitude-damping noise.
- Capture and restore simulator state and RNG state.
- Step through circuits with snapshots, breakpoints, replay, source locations,
  classical state, and measurement history.
- Discover, create, and recommend engines through `EngineRegistry`.
- Run optional Python/JAX simulation, gradient, and vectorized sweep
  workflows.

## Simulation engines

| Engine | Representation | Primary use |
|---|---|---|
| **State-vector** | Complex amplitudes in separate real and imaginary `Float64Array`s | Exact pure-state simulation |
| **Density-matrix** | Complex density matrix for mixed states | Mixed states and Kraus channels |
| **Stabilizer** | Aaronson-Gottesman binary symplectic tableau | Clifford-only circuits |
| **Sparse state-vector** | Map-backed non-zero amplitudes with dense fallback | Sparse circuits and large qubit counts |

### Built-in operations

State-vector, density-matrix, and sparse state-vector engines support:

```text
h x y z s t sdg tdg rx ry rz u1 u3 cx cz ccx swap measure reset
```

The stabilizer engine supports Clifford operations:

```text
h x y z s sdg cx cz swap measure reset
```

It explicitly rejects non-Clifford operations such as `t`, `tdg`, rotations,
`u1`, `u3`, and `ccx`.

### Supported qubit limits

| Engine | Qubit behavior |
|---|---|
| State-vector | Hard maximum 28; directly constructed instances default to 12 unless `maxQubits` is set |
| Density-matrix | Hard maximum 10 |
| Stabilizer | Configurable maximum; default 100; analytic probability and state-vector enumeration are capped at 12 |
| Sparse state-vector | Default maximum 28; configurable through constructor options |

The state-vector engine's estimated peak memory includes the state vector and
an independent checkpoint copy. The density-matrix engine stores `4^n`
complex matrix elements and therefore scales more aggressively.

## Architecture

```mermaid
flowchart LR
    User[Application or script] --> API[QCore public API]
    API --> Registry[EngineRegistry]
    Registry --> SV[State-vector]
    Registry --> DM[Density-matrix]
    Registry --> ST[Stabilizer]
    Registry --> SP[Sparse state-vector]
    API --> Compiler[Compiler and language adapters]
    Compiler --> SV
    API --> Debugger[Debugger]
    Debugger --> SV
    API --> Bridge[Optional Python/JAX bridge]
    Bridge --> Worker[qstudio_bridge.py]
    Worker --> JAX[jax_quantum.py]
```

The public entry point is [`src/index.js`](../QCore/src/index.js). It exports:

- the four simulation engines;
- `EngineRegistry`, `EngineRegistrationError`, and `EngineNotFoundError`;
- `defaultEngineRegistry`;
- debugger classes;
- noise-channel classes;
- the Silq compiler and language registry;
- optional framework bridge classes.

The registry pre-registers `state-vector`, `density-matrix`, `stabilizer`, and
`sparse-state-vector`. It provides creation, discovery, metadata, limits,
replacement, and recommendation methods. Its recommendation heuristic selects
the stabilizer engine for Clifford-only circuits and state-vector for circuits
containing non-Clifford operations.

For source execution, a language adapter is selected or the Silq compiler is
used as a fallback. Callers with compiled QuantumIR can invoke `runIR(...)`
directly.

The Python/JAX bridge is separate from native JavaScript execution. It is not
required by the native engines, compiler, debugger, or noise components.

## Installation

### Prerequisites

- Node.js 20 or newer.
- Python 3 only for the optional Python/JAX bridge.

### JavaScript package

Run these commands from the QCore repository root:

```bash
npm install
```

The native engines use Node.js built-ins and have no third-party npm runtime
dependencies. `npm install` is optional for direct source use, but it is useful
for installing the package as a local dependency.

To install QCore in another local project:

```bash
npm install /path/to/QCore
```

### Optional Python/JAX dependencies

```bash
python3 -m pip install -r requirements.txt
```

Optional Google Quantum AI integrations are separated into:

```bash
python3 -m pip install -r requirements-optional.txt
```

Install the Python test runner separately:

```bash
python3 -m pip install pytest
```

The Python bridge is run from source; this repository does not include Python
package metadata.

## Quick start

The following example runs from the `aaaa/` folder and prepares a two-qubit
Bell state:

```javascript
const { StateVectorSimulator } = require("../QCore");

(async () => {
  const simulator = new StateVectorSimulator({
    seed: 42,
    maxQubits: 2,
  });

  const result = await simulator.runIR({
    qubits: 2,
    operations: [
      { opcode: "h", targets: [0] },
      { opcode: "cx", controls: [0], targets: [1] },
    ],
  }, 1024);

  console.log(result.probabilities);
})();
```

The result is approximately:

```text
{ "11": 0.5000000000000001, "00": 0.5000000000000001 }
```

The exact object key order is not significant.

### Engine registry example

```javascript
const { defaultEngineRegistry } = require("../QCore");

(async () => {
  const simulator = defaultEngineRegistry.createEngine("density-matrix", {
    seed: 7,
    maxQubits: 2,
  });

  const result = await simulator.runIR({
    qubits: 2,
    operations: [
      { opcode: "h", targets: [0] },
      { opcode: "cx", controls: [0], targets: [1] },
    ],
  }, 256);

  console.log(result.probabilities);
})();
```

## API overview

| Export | Purpose |
|---|---|
| `StateVectorSimulator` | Exact pure-state complex amplitude simulation |
| `DensityMatrixSimulator` | Mixed-state and Kraus-channel simulation |
| `StabilizerSimulator` | Clifford/tableau simulation |
| `SparseStateVectorSimulator` | Sparse state-vector simulation with dense fallback |
| `EngineRegistry` | Register, discover, and create engines |
| `defaultEngineRegistry` | Built-in registry singleton |
| `QuantumDebugger` | Step-through debugger over compiled IR |
| `DebuggerService` | Create and dispatch debugger sessions |
| `NoiseModel` and channel classes | Kraus-channel base and built-in channels |
| `SilqCompiler` | Silq source compiler |
| `defaultLanguageRegistry` | Default source-language registry |
| `QuantumFrameworkBridge` | JSON-lines Python worker manager |
| `JaxQuantumAdapter` | Optional JAX adapter |

The engine API uses `runIR(ir, shots, options)`. Engine instances also expose
`supportsGate(...)`, `getLimits(...)`, and, where supported,
`captureExecutionState(...)` and `restoreExecutionState(...)`.

See the [API guide](../QCore/docs/API.md) and [architecture guide](../QCore/docs/ARCHITECTURE.md).

## Testing

Run the commands from the QCore repository root:

```bash
npm test
npm run test:python
npm run test:all
```

Verified current results:

| Suite | Result |
|---|---|
| JavaScript | **482 passed, 0 failed, 0 skipped** |
| Python/JAX | **16 passed, 0 failed, 0 skipped** |

The JavaScript command covers unit, compiler, debugger, engine, noise,
checkpoint, sparse, and independent audit tests. The Python command covers the
JSON-lines bridge, JAX simulation, trajectories, gradients, input validation,
and missing-JAX fallback.

The test command is defined in [`package.json`](../QCore/package.json), and
test files are in [`tests/`](../QCore/tests/).

## Numerical and mathematical validation

The repository's mathematical evidence uses an independent NumPy reference
implementation that does not call QCore. Expected values are derived from
standard quantum definitions, then compared with QCore execution.

Current audit totals from
[`MATHEMATICAL_PROOFS/results.json`](../QCore/MATHEMATICAL_PROOFS/results.json):

| Result | Count |
|---|---:|
| Passed | 68 |
| Failed | 0 |
| Errors | 0 |
| Skipped | 2 |
| Total | 70 |

The two skipped records are not failures. These are numerical validation
checks, **not** a formal mathematical proof of the entire simulator.

Evidence:

- [Correctness report](../QCore/MATHEMATICAL_PROOFS/CORRECTNESS_REPORT.md)
- [Independent audit](../QCore/MATHEMATICAL_PROOFS/INDEPENDENT_AUDIT.md)
- [Methodology](../QCore/MATHEMATICAL_PROOFS/METHODOLOGY.md)
- [Machine-readable results](../QCore/MATHEMATICAL_PROOFS/results.json)

## Cross-simulator evidence

The repository's staged cross-simulator report records **30/30 checks passed**
for QCore against Cirq and PennyLane Lightning on six comparison circuits.
Qiskit Aer was unavailable in that execution environment and remains
documented as incomplete rather than represented as a pass.

The benchmark evidence separately records **666** performance comparisons
against Qiskit Aer, Cirq, PennyLane, and Quimb. Those comparisons are timing
evidence, not a correctness-equivalence claim.

See:

- [Independent mathematical audit](../QCore/MATHEMATICAL_PROOFS/INDEPENDENT_AUDIT.md)
- [Benchmark scorecard](../QCore/BENCHMARK_PROOFS/COMPETITIVE_SCORECARD.md)
- [Benchmark methodology](../QCore/BENCHMARK_PROOFS/METHODOLOGY.md)
- [Raw benchmark results](../QCore/BENCHMARK_PROOFS/raw_results.json)

## Performance

The benchmark evidence contains 666 comparisons:

| Result | Count |
|---|---:|
| QCore wins | 107 |
| Competitor wins | 559 |
| Ties | 0 |

The time-weighted competitor/QCore ratio is **5.046**, reported as
approximately **5.05x faster for competitors overall**. QCore was comparatively
most competitive on the CX workload, with 24 wins out of 90 comparisons.

These measurements are environment-specific. They do not establish that QCore
is universally faster than Qiskit Aer, Cirq, PennyLane, or Quimb.

Evidence:

- [Benchmark scorecard](../QCore/BENCHMARK_PROOFS/COMPETITIVE_SCORECARD.md)
- [Independent audit](../QCore/BENCHMARK_PROOFS/INDEPENDENT_AUDIT.md)
- [Raw results](../QCore/BENCHMARK_PROOFS/raw_results.json)

## Optimisation 001

Optimisation 001 replaces the per-shot linear CDF scan in
`StateVectorSimulator.sampleWith(...)` with a precomputed threshold array and
binary-search lower bound.

The report records:

- 15 focused sampling tests;
- exact equivalence to the original linear scan for fixed seeded sampling;
- preserved RNG call order and output shape;
- end-to-end `runIR` median improvements of approximately **1.25x–2.6x**
  across the tested configurations.

These are measured results for the tested circuits and hardware, not a general
performance guarantee.

Evidence:

- [Optimisation report](../QCore/OPTIMISATION_PROOFS/OPTIMISATION_001_REPORT.md)
- [Machine-readable results](../QCore/OPTIMISATION_PROOFS/OPTIMISATION_001_RESULTS.json)

## Known limitations

### Numerical and implementation limits

- State-vector memory grows exponentially with qubit count.
- Density-matrix storage grows as `O(4^n)`.
- Sparse simulation may automatically fall back to dense storage and can
  temporarily require additional memory.
- State-vector probability output filters entries at a `1e-12` threshold.
- Density-matrix validity methods are queries rather than runtime assertions.
- Stabilizer and sparse engines use a deterministic Mulberry32 variant that
  differs from the canonical variant used by the other engines.

### Functional limits

- Stabilizer simulation supports only Clifford operations.
- Noise channels are single-qubit channels; correlated multi-qubit noise is
  not implemented.
- Native execution is single-threaded, with no GPU or distributed backend.
- The optional Python/JAX bridge requires a separate Python environment.
- No hardware backend or real-time quantum computer interface is included.

### Evidence boundaries

The staged reports preserve executed test and benchmark results. They do not
constitute formal certification, IBM endorsement, or a mathematical proof of
the entire simulator.

See the [limitations guide](../QCore/docs/LIMITATIONS.md) and
[complete file inventory](../QCore/FILE_INVENTORY.md).

## Roadmap

No formal roadmap is published in this repository. The following priorities
are evidence-backed gaps, not commitments:

- obtain external independent academic review;
- extend cross-simulator correctness validation to unavailable platforms;
- add continuous integration for repeated test execution;
- continue performance work with reproducible environment metadata;
- document and address numerical/runtime limitations as they are verified.

## Contributing

No separate contribution policy is included in the repository. Contributions
should:

- remain focused and preserve existing behavior;
- avoid unrelated source or documentation changes;
- add tests for behavior that is introduced or corrected;
- run `npm test` and `npm run test:python` when applicable;
- avoid claiming formal certification or hardware execution.

## License and acknowledgements

QCore is licensed under the Apache License, Version 2.0. See:

- [LICENSE](../QCore/LICENSE)
- [NOTICE](../QCore/NOTICE)

The mathematical methodology acknowledges standard references including
Nielsen and Chuang, Preskill, Aaronson-Gottesman, Kraus, Choi, and Davis.
See the [mathematical methodology](../QCore/MATHEMATICAL_PROOFS/METHODOLOGY.md)
for the evidence map.
