# Security Policy

## Supported Versions

The current repository does not contain a package manifest, release metadata,
version file, or published release history. The repository therefore does not
declare a supported-version schedule or a security-fix commitment for any
release.

Until maintainers define a release and support policy, security fixes should be
developed against the latest repository contents. This document does not
invent a version or promise backports to older releases.

## Reporting a Vulnerability

Do not disclose a suspected vulnerability publicly before maintainers have had
an opportunity to investigate it.

Please report security vulnerabilities privately through GitHub's **Report a
vulnerability** feature in the QCore repository's Security tab.

Do not disclose vulnerabilities publicly until the maintainers have
investigated the issue and coordinated an appropriate response.

Do not send secrets, credentials, private data, or unnecessary personal
information in a report.

### What to Include in a Report

A useful report should contain:

- a clear description of the vulnerability;
- the affected component or file;
- a minimal set of steps to reproduce the issue;
- expected and actual behavior;
- the potential impact and any relevant threat model;
- relevant logs or a proof of concept;
- the Node.js version, operating system, architecture, and QCore settings used;
- any relevant circuit, checkpoint, or input data, with secrets removed.

Prefer a minimal proof of concept. Do not include API keys, passwords, tokens,
private keys, personal data, or sensitive repository contents.

## Response Process

The responsible process is:

1. Acknowledge the report.
2. Assess and reproduce the issue.
3. Determine severity and the affected repository contents.
4. Develop and test a fix.
5. Coordinate disclosure and publish an advisory when appropriate.

This policy does not promise a response or resolution deadline because no
maintainer-approved service-level commitment is documented.

## Security Scope

The current repository contains JavaScript simulator, debugger, engine
registry, and noise modules. It does not currently contain a package manifest,
Python/JAX bridge, dependency manifest, test suite, or a documented release
package.

The following areas are relevant to the current source:

### Malformed circuits and inputs

The simulator engines validate qubit counts, operation arrays, shot counts,
operation opcodes, qubit indices, controls, targets, and several dynamic
operation constraints. The debugger additionally validates source size,
qubit count, operation count, owner/session identifiers, action names, and
action payloads.

Malformed input should fail with a descriptive error rather than being
silently accepted. Input validation remains an important security boundary
because untrusted circuits can cause excessive work or invalid memory access.

### Resource exhaustion and qubit allocation

The engines enforce configured qubit, operation, and shot limits:

- State-vector: hard maximum 28 qubits; configurable operation and shot limits.
- Density-matrix: hard maximum 10 qubits.
- Stabilizer: configurable qubit maximum; default 100.
- Sparse state-vector: configurable qubit maximum; default 28.

The state-vector and density-matrix engines estimate peak memory before
allocation and reject requests that exceed their memory budget. The sparse
engine performs memory-budget checks for dense fallback and checkpoint
allocation. The debugger limits source size, qubit count, and compiled
operation count.

These controls reduce accidental resource exhaustion, but they do not
guarantee protection from every hostile workload. Memory-budget option
validation and complete host-level resource isolation are not implemented by
this repository.

### Numerical stability and invalid values

The engines use Float64 arithmetic and validate several numerical inputs,
including noise-channel parameters in `[0, 1]`. Numerical checks are not a
replacement for input validation or host resource limits.

Potential security-relevant concerns include:

- NaN or Infinity propagation;
- invalid or non-finite gate parameters;
- large or malformed shot counts;
- normalization drift;
- incorrect probability filtering;
- numerical edge cases in checkpoint restore.

Contributors should add regression tests for any security fix involving
numeric validation or error handling.

### Checkpoint and restore

The state-vector, density-matrix, stabilizer, and sparse engines support
checkpoint capture and restore. Restore methods validate checkpoint structure,
array lengths, qubit counts, and supported RNG state before copying values.

Checkpoint data is not a general-purpose serialization format. A caller
should treat checkpoint objects as trusted application state unless a separate
authenticated or validated persistence format is added.

Current checkpoint validation is source-level validation, not a formal
security boundary. It does not provide:

- authentication or integrity protection;
- encryption;
- schema versioning;
- safe handling of arbitrary serialized objects from untrusted storage.

### Python/JAX bridge

The current repository does not contain a Python/JAX bridge or Python
dependency files. Therefore, no Python subprocess, JSON-lines protocol,
Python package dependency, or JAX-specific boundary is currently present in
this repository.

Do not infer that a bridge is supported from documentation in another folder.
If a bridge is added later, its process invocation, JSON parsing, worker
arguments, resource limits, and dependency handling must be reviewed
separately.

### Dependencies

The current repository does not contain `package.json`, `requirements.txt`,
`requirements-optional.txt`, a lockfile, or an npm/Python dependency
declaration. There are therefore no dependency versions or dependency
vulnerability status to claim.

The current source modules use Node.js built-ins and relative JavaScript
imports. Dependency vulnerability monitoring should be added when dependency
manifests are introduced.

### File handling

The current repository contains static website files and JavaScript simulator
modules. It does not contain a server-side file upload, persistence, or
deserialization API in the inspected source.

The static website should not be treated as a security boundary. It should not
be used to expose secrets or privileged data.

## Existing Security Controls

Verified controls in the current source include:

- qubit-count, operation-count, shot-count, and operation validation;
- memory-budget checks before state-vector and density-matrix allocation;
- dense-fallback memory checks in the sparse engine;
- debugger source-size, qubit-count, operation-count, action, and payload
  validation;
- checkpoint structure and array-length validation;
- noise-channel parameter validation;
- descriptive errors for invalid operations and unsupported engines;
- explicit limits for dynamic trajectory shots and work units.

These controls are existing implementation behavior. They are not evidence of
a completed security audit or penetration test.

## Recommended Future Improvements

The following improvements are recommendations, not implemented controls:

- add a maintainer-approved private reporting channel;
- add a package manifest and dependency lockfiles;
- add automated dependency vulnerability scanning;
- add a dedicated security test suite;
- validate all constructor options as finite, correctly typed values;
- define and test host-level resource limits for untrusted workloads;
- add checkpoint schema versioning, integrity checks, and explicit trust
  requirements;
- add a formal threat model and security review process;
- document the supported version and release policy.

## Security Best Practices

Contributors should:

- never commit API keys, passwords, tokens, private keys, or private data;
- validate untrusted inputs before allocation or execution;
- preserve existing resource and memory limits;
- keep dependencies updated when dependency manifests are introduced;
- add regression tests for security fixes;
- avoid logging secrets, sensitive circuit data, or private checkpoint contents;
- avoid unsafe deserialization or execution of untrusted data;
- disclose vulnerabilities privately and allow maintainers to investigate;
- avoid claiming a security audit, certification, or compliance without
  independent evidence.

## Security Review Status

This repository has not been independently verified as having undergone a
security audit or penetration test. No such claim is made here.

GitHub's private vulnerability-reporting feature is the reporting channel
identified by this policy. Maintainers must configure the repository's Security
tab before it can be used operationally.
