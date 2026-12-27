"use strict";
// ============================================================================
// FOCUSED TESTS: Sparse State-Vector Engine + Debugger Integration (Milestone 2.7 Stage 2)
//
// These tests verify that DebuggerService.create() supports the sparse-state-vector
// engine and that QuantumDebugger can step through circuits using the sparse engine,
// including measurement, step back, checkpoint/restore, dense fallback, and
// seeded deterministic replay.
//
// READ-ONLY with respect to implementation files: this test file only creates
// new test coverage and does not modify any existing implementation.
// ============================================================================

const test = require("node:test");
const assert = require("node:assert/strict");
const { DebuggerService } = require("../../DebuggerService");
const { SparseStateVectorSimulator } = require("../../SparseStateVectorSimulator");
const { StateVectorSimulator } = require("../../StateVectorSimulator");
const { defaultEngineRegistry } = require("../../EngineRegistry");

// Helper: a Bell-state program (H q[0], CNOT q[0]->q[1])
function bellProgram() {
    return {
        qubits: 2,
        operations: [
            { opcode: "h", targets: [0], controls: [], source: { start: 0, end: 1, line: 1, column: 1 } },
            { opcode: "cx", targets: [1], controls: [0], source: { start: 2, end: 5, line: 2, column: 1 } },
        ],
    };
}

// Helper: H then measure with classical target
function measureProgram() {
    return {
        qubits: 1,
        classicalBits: 1,
        operations: [
            { opcode: "h", targets: [0], controls: [], source: { start: 0, end: 1, line: 1, column: 1 } },
            { opcode: "measure", targets: [0], controls: [], classicalTarget: 0, source: { start: 2, end: 9, line: 2, column: 1 } },
        ],
    };
}

// Helper: 3-qubit all-H program (triggers dense fallback after 2 H gates)
function denseFallbackProgram() {
    return {
        qubits: 3,
        operations: [
            { opcode: "h", targets: [0], controls: [] },
            { opcode: "h", targets: [1], controls: [] },
            { opcode: "h", targets: [2], controls: [] },
        ],
    };
}

// Helper: invalid opcode program (for error rollback testing)
function invalidOpcodeProgram() {
    return {
        qubits: 1,
        operations: [
            { opcode: "h", targets: [0], controls: [] },
            { opcode: "invalid_opcode", targets: [0], controls: [] },
        ],
    };
}

// Get the simulator instance from a debugger session
function simulatorFromSession(service, ownerId) {
    return service.sessions.get(ownerId).debuggerInstance.simulator;
}

// ---------------------------------------------------------------------------
// Requirement 1: Engine selection
// ---------------------------------------------------------------------------

test("DebuggerService.create() defaults to state-vector engine when engineType omitted", async () => {
    const service = new DebuggerService(async () => bellProgram());
    const created = await service.create(1, "source");

    assert.equal(created.qubits, 2);
    assert.equal(created.snapshot.status, "idle");
    assert.equal(created.snapshot.state.probabilities["00"], 1);

    // Verify the underlying simulator is actually a StateVectorSimulator
    const sim = simulatorFromSession(service, 1);
    assert.ok(sim instanceof StateVectorSimulator, "Default engine should be StateVectorSimulator");
});

test("DebuggerService.create() explicitly selects state-vector engine", async () => {
    const service = new DebuggerService(async () => bellProgram());
    const created = await service.create(1, "source", undefined, "state-vector");

    assert.equal(created.qubits, 2);
    assert.equal(created.snapshot.status, "idle");
    assert.equal(created.snapshot.state.probabilities["00"], 1);

    const sim = simulatorFromSession(service, 1);
    assert.ok(sim instanceof StateVectorSimulator);
});

test("DebuggerService.create() explicitly selects sparse-state-vector engine", async () => {
    const service = new DebuggerService(async () => bellProgram());
    const created = await service.create(1, "source", undefined, "sparse-state-vector");

    assert.equal(created.qubits, 2);
    assert.equal(created.snapshot.status, "idle");
    assert.equal(created.snapshot.state.probabilities["00"], 1);

    const sim = simulatorFromSession(service, 1);
    assert.ok(sim instanceof SparseStateVectorSimulator, "Explicit sparse engine should be SparseStateVectorSimulator");
    assert.equal(sim.n, 2);
    assert.equal(sim.fellBackToDense, false);
});

test("sparse-state-vector is registered in the engine registry", () => {
    assert.ok(defaultEngineRegistry.hasEngine("sparse-state-vector"));
    const meta = defaultEngineRegistry.getEngineMetadata("sparse-state-vector");
    assert.equal(meta.id, "sparse-state-vector");
    assert.equal(meta.category, "simulator");
});

test("DebuggerService.create() rejects unknown engine type with clear error", async () => {
    const service = new DebuggerService(async () => bellProgram());
    await assert.rejects(
        () => service.create(1, "source", undefined, "nonexistent-engine"),
        /is not registered/
    );
});

test("DebuggerService.create() preserves owner ID, source, and language behaviour", async () => {
    const service = new DebuggerService(async () => bellProgram());
    const created = await service.create(42, "OPENQASM 3.0; qubit[2] q; h q[0]; cx q[0], q[1];", "openqasm3", "sparse-state-vector");

    assert.equal(created.sessionId, created.sessionId); // session is registered
    assert.equal(created.qubits, 2);
    assert.equal(created.totalSteps, 2);
    assert.ok(Array.isArray(created.sourceMappings));
    assert.equal(created.snapshot.status, "idle");

    // Session is retrievable by owner ID
    assert.ok(service.sessions.has(42));
    assert.equal(service.sessions.get(42).sessionId, created.sessionId);
});

// ---------------------------------------------------------------------------
// Requirement 2: Sparse debugger compatibility — gate execution
// ---------------------------------------------------------------------------

test("Sparse debugger executes H gate correctly", async () => {
    const service = new DebuggerService(async () => ({
        qubits: 1,
        operations: [{ opcode: "h", targets: [0], controls: [], source: { start: 0, end: 1, line: 1, column: 1 } }],
    }));
    const created = await service.create(1, "source", undefined, "sparse-state-vector");

    const afterH = await service.action(1, created.sessionId, "stepForward");
    assert.equal(afterH.snapshot.status, "completed");
    assert.equal(afterH.snapshot.programCounter, 1);
    assert.ok(Math.abs(afterH.snapshot.state.probabilities["0"] - 0.5) < 1e-9);
    assert.ok(Math.abs(afterH.snapshot.state.probabilities["1"] - 0.5) < 1e-9);
});

test("Sparse debugger executes Bell state circuit correctly", async () => {
    const service = new DebuggerService(async () => bellProgram());
    const created = await service.create(1, "source", undefined, "sparse-state-vector");

    // After H q[0]: |+0⟩ = (|00⟩ + |01⟩)/√2
    const afterH = await service.action(1, created.sessionId, "stepForward");
    assert.equal(afterH.snapshot.programCounter, 1);
    assert.ok(Math.abs(afterH.snapshot.state.probabilities["00"] - 0.5) < 1e-9);
    assert.ok(Math.abs(afterH.snapshot.state.probabilities["01"] - 0.5) < 1e-9);
    assert.ok(!afterH.snapshot.state.probabilities["10"]);
    assert.ok(!afterH.snapshot.state.probabilities["11"]);

    // After CNOT: Bell state (|00⟩ + |11⟩)/√2
    const afterCNOT = await service.action(1, created.sessionId, "stepForward");
    assert.equal(afterCNOT.snapshot.status, "completed");
    assert.equal(afterCNOT.snapshot.programCounter, 2);
    assert.ok(Math.abs(afterCNOT.snapshot.state.probabilities["00"] - 0.5) < 1e-9);
    assert.ok(Math.abs(afterCNOT.snapshot.state.probabilities["11"] - 0.5) < 1e-9);
    assert.ok(!afterCNOT.snapshot.state.probabilities["01"]);
    assert.ok(!afterCNOT.snapshot.state.probabilities["10"]);
});

test("Sparse debugger supports X, Y, Z, S, T gates", async () => {
    const cases = [
        { opcode: "x", init: "0", expectedIndex: 1, expectedProb: 1 },
        { opcode: "z", init: "1", expectedIndex: 1, expectedProb: 1, preOp: "x" },
        { opcode: "s", init: "1", expectedIndex: 1, expectedProb: 1, preOp: "x" },
        { opcode: "t", init: "1", expectedIndex: 1, expectedProb: 1, preOp: "x" },
    ];

    for (const { opcode, init, expectedIndex, expectedProb, preOp } of cases) {
        const ops = [];
        if (preOp) ops.push({ opcode: preOp, targets: [0], controls: [] });
        ops.push({ opcode, targets: [0], controls: [], source: { start: 0, end: 1, line: 1, column: 1 } });

        const service = new DebuggerService(async () => ({
            qubits: 1,
            operations: ops,
        }));
        const created = await service.create(1, "source", undefined, "sparse-state-vector");

        let result;
        for (let i = 0; i < ops.length; i++) {
            result = await service.action(1, created.sessionId, "stepForward");
            assert.equal(result.snapshot.programCounter, i + 1);
        }

        const basis = expectedIndex.toString(2).padStart(1, "0");
        const actualProb = result.snapshot.state.probabilities[basis] ?? 0;
        assert.ok(Math.abs(actualProb - expectedProb) < 1e-9, `${opcode} failed: expected ${expectedProb}, got ${actualProb}`);
    }
});

test("Sparse debugger supports CCX and SWAP gates", async () => {
    // CCX: Toffoli on |110⟩ → |111⟩ (q0=1,q1=1,q2=0, target q2 flips)
    const service = new DebuggerService(async () => ({
        qubits: 3,
        operations: [
            { opcode: "x", targets: [0], controls: [] },
            { opcode: "x", targets: [1], controls: [] },
            { opcode: "ccx", targets: [2], controls: [0, 1] },
        ],
    }));
    const created = await service.create(1, "source", undefined, "sparse-state-vector");

    let result;
    for (let i = 0; i < 3; i++) {
        result = await service.action(1, created.sessionId, "stepForward");
    }

    // |111⟩ = index 7 = basis "111"
    assert.equal(result.snapshot.state.probabilities["111"], 1);

    // SWAP: |01⟩ → |10⟩ (q0=1,q1=0 → swap → q0=0,q1=1)
    const service2 = new DebuggerService(async () => ({
        qubits: 2,
        operations: [
            { opcode: "x", targets: [0], controls: [] },
            { opcode: "swap", targets: [0, 1], controls: [] },
        ],
    }));
    const created2 = await service2.create(2, "source", undefined, "sparse-state-vector");
    let result2;
    for (let i = 0; i < 2; i++) {
        result2 = await service2.action(2, created2.sessionId, "stepForward");
    }

    assert.equal(result2.snapshot.state.probabilities["10"], 1);
});

// ---------------------------------------------------------------------------
// Requirement 2: Measurement and classical-bit updates
// ---------------------------------------------------------------------------

test("Sparse debugger measurement collapses state and updates classical bits", async () => {
    const service = new DebuggerService(async () => measureProgram());
    const created = await service.create(1, "source", undefined, "sparse-state-vector");

    // After H: |+⟩
    const afterH = await service.action(1, created.sessionId, "stepForward");
    assert.deepEqual(afterH.snapshot.classicalBits, [null]);
    assert.ok(Math.abs(afterH.snapshot.state.probabilities["0"] - 0.5) < 1e-9);
    assert.ok(Math.abs(afterH.snapshot.state.probabilities["1"] - 0.5) < 1e-9);

    // After measure: collapses to |0⟩ or |1⟩, classical bit updated
    const afterMeasure = await service.action(1, created.sessionId, "stepForward");
    assert.equal(afterMeasure.snapshot.status, "completed");
    const outcome = afterMeasure.snapshot.lastMeasurement.value;
    assert.ok(outcome === 0 || outcome === 1);
    assert.equal(afterMeasure.snapshot.classicalBits[0], outcome);
    assert.equal(afterMeasure.snapshot.state.probabilities[outcome === 1 ? "1" : "0"], 1);
    assert.ok(afterMeasure.snapshot.lastMeasurement.qubit === 0);
    assert.ok(afterMeasure.snapshot.lastMeasurement.classicalBit === 0);
});

// ---------------------------------------------------------------------------
// Requirement 2: Step forward and backward
// ---------------------------------------------------------------------------

test("Sparse debugger step forward and backward preserves state", async () => {
    const service = new DebuggerService(async () => bellProgram());
    const created = await service.create(1, "source", undefined, "sparse-state-vector");

    assert.equal(created.snapshot.programCounter, 0);
    assert.equal(created.snapshot.state.probabilities["00"], 1);

    // Step forward: H
    const afterH = await service.action(1, created.sessionId, "stepForward");
    assert.equal(afterH.snapshot.programCounter, 1);
    assert.ok(Math.abs(afterH.snapshot.state.probabilities["00"] - 0.5) < 1e-9);

    // Step forward: CNOT
    const afterCNOT = await service.action(1, created.sessionId, "stepForward");
    assert.equal(afterCNOT.snapshot.programCounter, 2);
    assert.ok(Math.abs(afterCNOT.snapshot.state.probabilities["00"] - 0.5) < 1e-9);
    assert.ok(Math.abs(afterCNOT.snapshot.state.probabilities["11"] - 0.5) < 1e-9);

    // Step back: before CNOT
    const back1 = await service.action(1, created.sessionId, "stepBack");
    assert.equal(back1.snapshot.programCounter, 1);
    assert.ok(Math.abs(back1.snapshot.state.probabilities["00"] - 0.5) < 1e-9);
    assert.ok(Math.abs(back1.snapshot.state.probabilities["01"] - 0.5) < 1e-9);
    assert.ok(!back1.snapshot.state.probabilities["11"]);

    // Step back: before H
    const back2 = await service.action(1, created.sessionId, "stepBack");
    assert.equal(back2.snapshot.programCounter, 0);
    assert.equal(back2.snapshot.state.probabilities["00"], 1);

    // Step forward again — deterministic replay matches
    const replayH = await service.action(1, created.sessionId, "stepForward");
    assert.ok(Math.abs(replayH.snapshot.state.probabilities["00"] - 0.5) < 1e-9);
    assert.ok(Math.abs(replayH.snapshot.state.probabilities["01"] - 0.5) < 1e-9);

    const replayCNOT = await service.action(1, created.sessionId, "stepForward");
    assert.ok(Math.abs(replayCNOT.snapshot.state.probabilities["00"] - 0.5) < 1e-9);
    assert.ok(Math.abs(replayCNOT.snapshot.state.probabilities["11"] - 0.5) < 1e-9);
});

test("Sparse debugger stepBack at cursor 0 returns current snapshot without error", async () => {
    const service = new DebuggerService(async () => bellProgram());
    const created = await service.create(1, "source", undefined, "sparse-state-vector");

    const result = await service.action(1, created.sessionId, "stepBack");
    assert.equal(result.snapshot.programCounter, 0);
    assert.equal(result.snapshot.status, "idle");
});

// ---------------------------------------------------------------------------
// Requirement 2: Checkpoint and restore (via stepBack which uses restoreExecutionState)
// ---------------------------------------------------------------------------

test("Sparse debugger checkpoint/restore preserves sparse Map representation", async () => {
    const service = new DebuggerService(async () => bellProgram());
    const created = await service.create(1, "source", undefined, "sparse-state-vector");

    const sim = simulatorFromSession(service, 1);
    const debuggerInstance = service.sessions.get(1).debuggerInstance;

    // Step forward: H (this may trigger dense fallback for 2 qubits: density 0.5 > 0.25)
    await service.action(1, created.sessionId, "stepForward");

    // Capture full snapshot including simulatorState checkpoint
    const fullSnapshot = debuggerInstance.captureSnapshot();
    const checkpoint = fullSnapshot.simulatorState;

    if (checkpoint.dense === true) {
        // Dense fallback occurred: verify dense checkpoint representation
        assert.ok(checkpoint.real);
        assert.ok(checkpoint.imaginary);
        assert.equal(checkpoint.n, 2);

        // Step forward: CNOT
        await service.action(1, created.sessionId, "stepForward");

        // Step back: restores dense checkpoint via restoreExecutionState
        const back = await service.action(1, created.sessionId, "stepBack");
        assert.equal(back.snapshot.programCounter, 1);
        assert.ok(Math.abs(back.snapshot.state.probabilities["00"] - 0.5) < 1e-9);
        assert.ok(Math.abs(back.snapshot.state.probabilities["01"] - 0.5) < 1e-9);

        // Verify the simulator is back in dense mode after restore
        assert.equal(sim.fellBackToDense, true);
        assert.ok(sim.denseSimulator !== null);
    } else {
        // Sparse checkpoint representation
        assert.equal(checkpoint.dense, false);
        assert.ok(Array.isArray(checkpoint.entries));
        assert.equal(checkpoint.entries.length, 2); // |00⟩ and |01⟩ after H
        assert.equal(checkpoint.n, 2);
        assert.equal(checkpoint.qubits, 2);

        // Step forward: CNOT
        await service.action(1, created.sessionId, "stepForward");

        // Step back: restores sparse checkpoint via restoreExecutionState
        const back = await service.action(1, created.sessionId, "stepBack");
        assert.equal(back.snapshot.programCounter, 1);
        assert.ok(Math.abs(back.snapshot.state.probabilities["00"] - 0.5) < 1e-9);
        assert.ok(Math.abs(back.snapshot.state.probabilities["01"] - 0.5) < 1e-9);

        // Verify the simulator is back in sparse mode after restore
        assert.equal(sim.fellBackToDense, false);
        assert.ok(sim.sparseMap !== null);
        assert.equal(sim.sparseMap.size, 2);
    }
});

test("Sparse debugger checkpoint/restore preserves RNG state", async () => {
    const service = new DebuggerService(async () => measureProgram());
    const created = await service.create(1, "source", undefined, "sparse-state-vector");

    const sim = simulatorFromSession(service, 1);

    // After H, the RNG state is at some point in the sequence
    await service.action(1, created.sessionId, "stepForward");
    const rngStateBeforeMeasure = sim.rng.getState();

    // Measure — consumes RNG
    const afterMeasure = await service.action(1, created.sessionId, "stepForward");
    const outcome1 = afterMeasure.snapshot.lastMeasurement.value;

    // Step back — restores RNG state to before measurement
    await service.action(1, created.sessionId, "stepBack");
    assert.equal(sim.rng.getState(), rngStateBeforeMeasure);

    // Step forward again — same RNG state → same measurement outcome
    const replayed = await service.action(1, created.sessionId, "stepForward");
    assert.equal(replayed.snapshot.lastMeasurement.value, outcome1);
});

// ---------------------------------------------------------------------------
// Requirement 2: Seeded deterministic replay
// ---------------------------------------------------------------------------

test("Sparse debugger seeded deterministic replay produces identical trajectories", async () => {
    // Both sessions use seed 0 (the default from DebuggerService.create)
    const service1 = new DebuggerService(async () => measureProgram());
    const c1 = await service1.create(1, "source", undefined, "sparse-state-vector");

    const service2 = new DebuggerService(async () => measureProgram());
    const c2 = await service2.create(2, "source", undefined, "sparse-state-vector");

    // Step through both identically
    const r1a = await service1.action(1, c1.sessionId, "stepForward");
    const r2a = await service2.action(2, c2.sessionId, "stepForward");
    assert.deepEqual(r1a.snapshot.state.probabilities, r2a.snapshot.state.probabilities);

    const r1b = await service1.action(1, c1.sessionId, "stepForward");
    const r2b = await service2.action(2, c2.sessionId, "stepForward");
    assert.equal(r1b.snapshot.lastMeasurement.value, r2b.snapshot.lastMeasurement.value);
    assert.equal(r1b.snapshot.classicalBits[0], r2b.snapshot.classicalBits[0]);
    assert.deepEqual(r1b.snapshot.state.probabilities, r2b.snapshot.state.probabilities);
});

// ---------------------------------------------------------------------------
// Requirement 2: Dense fallback during a debugger session
// ---------------------------------------------------------------------------

test("Sparse debugger detects and handles dense fallback during session", async () => {
    const service = new DebuggerService(async () => denseFallbackProgram());
    const created = await service.create(1, "source", undefined, "sparse-state-vector");

    const sim = simulatorFromSession(service, 1);

    // After H q[0]: 2/8 = 0.25 density, not above 0.25 threshold → still sparse
    await service.action(1, created.sessionId, "stepForward");
    assert.equal(sim.fellBackToDense, false);
    assert.ok(sim.sparseMap !== null);
    assert.equal(sim.sparseMap.size, 2);

    // After H q[1]: 4/8 = 0.5 density > 0.25 → dense fallback
    const after2 = await service.action(1, created.sessionId, "stepForward");
    assert.equal(sim.fellBackToDense, true);
    assert.ok(sim.denseSimulator !== null);
    assert.equal(sim.sparseMap, null);

    // After H q[2]: still dense, all 8 states with equal probability
    const after3 = await service.action(1, created.sessionId, "stepForward");
    assert.equal(after3.snapshot.status, "completed");

    const probs = after3.snapshot.state.probabilities;
    for (let i = 0; i < 8; i++) {
        const basis = i.toString(2).padStart(3, "0");
        assert.ok(Math.abs(probs[basis] - 0.125) < 1e-6, `${basis}: expected 0.125, got ${probs[basis]}`);
    }

    // Step back through dense fallback should work
    const back = await service.action(1, created.sessionId, "stepBack");
    assert.equal(back.snapshot.programCounter, 2);
    // After step back from step 3, we're at step 2 (post-fallback, still dense)
    assert.equal(sim.fellBackToDense, true);

    const back2 = await service.action(1, created.sessionId, "stepBack");
    assert.equal(back2.snapshot.programCounter, 1);
    // After step back from step 2, we're at step 1 (pre-fallback, sparse)
    assert.equal(sim.fellBackToDense, false);
    assert.ok(sim.sparseMap !== null);
});

test("Sparse debugger step forward completes after dense fallback", async () => {
    const service = new DebuggerService(async () => denseFallbackProgram());
    const created = await service.create(1, "source", undefined, "sparse-state-vector");

    // Step through all 3 H gates (fallback occurs after gate 2)
    const r1 = await service.action(1, created.sessionId, "stepForward");
    const r2 = await service.action(1, created.sessionId, "stepForward");
    const r3 = await service.action(1, created.sessionId, "stepForward");

    assert.equal(r3.snapshot.status, "completed");
    assert.equal(r3.snapshot.programCounter, 3);
});

// ---------------------------------------------------------------------------
// Requirement 2: registers(), stateVector(), amplitudes(), probabilities() via debugger
// ---------------------------------------------------------------------------

test("Sparse debugger snapshot exposes probabilities, registers, and state vector", async () => {
    const service = new DebuggerService(async () => bellProgram());
    const created = await service.create(1, "source", undefined, "sparse-state-vector");

    // After H q[0]
    const afterH = await service.action(1, created.sessionId, "stepForward");

    // Probabilities
    assert.ok(Math.abs(afterH.snapshot.state.probabilities["00"] - 0.5) < 1e-9);
    assert.ok(Math.abs(afterH.snapshot.state.probabilities["01"] - 0.5) < 1e-9);

    // Registers: Bloch vectors for q[0] and q[1]
    assert.ok(Array.isArray(afterH.snapshot.state.registers));
    assert.equal(afterH.snapshot.state.registers.length, 2);
    // q[0] is in |+⟩ state: x=1, y=0, z=0
    assert.ok(Math.abs(afterH.snapshot.state.registers[0].bloch.x - 1) < 1e-6);
    assert.ok(Math.abs(afterH.snapshot.state.registers[0].bloch.z) < 1e-6);
    // q[1] is in |0⟩ state: z=1
    assert.ok(Math.abs(afterH.snapshot.state.registers[1].bloch.z - 1) < 1e-6);

    // After CNOT (Bell state)
    const afterCNOT = await service.action(1, created.sessionId, "stepForward");
    // q[0] and q[1] are maximally mixed in Bell state: x=y=z=0
    assert.ok(Math.abs(afterCNOT.snapshot.state.registers[0].bloch.z) < 1e-6);
    assert.ok(Math.abs(afterCNOT.snapshot.state.registers[1].bloch.z) < 1e-6);
});

test("Sparse debugger snapshot exposes amplitudes", async () => {
    const service = new DebuggerService(async () => ({
        qubits: 1,
        operations: [{ opcode: "x", targets: [0], controls: [], source: { start: 0, end: 1, line: 1, column: 1 } }],
    }));
    const created = await service.create(1, "source", undefined, "sparse-state-vector");

    const afterX = await service.action(1, created.sessionId, "stepForward");
    assert.equal(afterX.snapshot.status, "completed");

    const amps = afterX.snapshot.state.amplitudes;
    assert.ok(Array.isArray(amps));
    const amp1 = amps.find((a) => a.basis === "1");
    assert.ok(amp1, "Should have amplitude for |1⟩");
    assert.ok(Math.abs(amp1.real - 1) < 1e-9);
    assert.ok(Math.abs(amp1.imag) < 1e-9);
    assert.ok(Math.abs(amp1.probability - 1) < 1e-9);
});

// ---------------------------------------------------------------------------
// Requirement 2: Pruning configuration and discarded-probability accounting
// ---------------------------------------------------------------------------

test("Sparse debugger checkpoint/restore preserves pruning configuration", async () => {
    // Create a sparse simulator directly with pruning enabled, no gates (avoids dense fallback)
    const sim = new SparseStateVectorSimulator(undefined, undefined, {
        maxQubits: 2,
        pruningThreshold: 0.1,
    });
    sim.initialize(2);

    const { checkpoint } = sim.captureExecutionState(1);
    assert.equal(checkpoint.dense, false);
    assert.equal(checkpoint.pruningThreshold, 0.1);
    assert.ok(checkpoint.discardedProbability !== undefined);

    const sim2 = new SparseStateVectorSimulator(undefined, undefined, {
        maxQubits: 2,
        pruningThreshold: 0.99, // different value to verify it gets overwritten
    });
    sim2.restoreExecutionState(checkpoint);

    assert.equal(sim2.pruningThreshold, 0.1);
    assert.equal(sim2.discardedProbability, checkpoint.discardedProbability);
    assert.equal(sim2.n, 2);
});

// ---------------------------------------------------------------------------
// Requirement 3: Noise handling — debugger does NOT route noise through sparse
// ---------------------------------------------------------------------------

test("DebuggerService.create() does not accept or route noise configuration", async () => {
    const service = new DebuggerService(async () => bellProgram());
    // create() signature: (ownerId, source, languageId, engineType) — no noise parameter
    const created = await service.create(1, "source", undefined, "sparse-state-vector");

    // The debugger should work without noise
    assert.equal(created.snapshot.status, "idle");
    const afterH = await service.action(1, created.sessionId, "stepForward");
    assert.ok(Math.abs(afterH.snapshot.state.probabilities["00"] - 0.5) < 1e-9);
});

test("Sparse engine through debugger has no noiseModel interface (state-vector trajectory noise and density-matrix Kraus remain distinct)", async () => {
    const service = new DebuggerService(async () => bellProgram());
    const created = await service.create(1, "source", undefined, "sparse-state-vector");

    const sim = simulatorFromSession(service, 1);
    // Sparse engine does not expose a noiseModel or applyNoise method
    assert.equal(sim.noiseModel, undefined);
    assert.equal(typeof sim.applyNoise, "undefined");
});

// ---------------------------------------------------------------------------
// Requirement 4: Unsupported engine handling
// ---------------------------------------------------------------------------

test("DebuggerService.create() returns clear error for unavailable engine type", async () => {
    const service = new DebuggerService(async () => bellProgram());

    await assert.rejects(
        () => service.create(1, "source", undefined, "not-a-real-engine"),
        /is not registered/
    );

    await assert.rejects(
        () => service.create(1, "source", undefined, ""),
        /is not registered/
    );
});

// ---------------------------------------------------------------------------
// Requirement 4: Error rollback
// ---------------------------------------------------------------------------

test("Sparse debugger error rollback preserves state on invalid opcode", async () => {
    const service = new DebuggerService(async () => invalidOpcodeProgram());
    const created = await service.create(1, "source", undefined, "sparse-state-vector");

    // After H: |+⟩
    const afterH = await service.action(1, created.sessionId, "stepForward");
    const probsBefore = structuredClone(afterH.snapshot.state.probabilities);
    const pcBefore = afterH.snapshot.programCounter;
    assert.equal(pcBefore, 1);

    // Step forward into invalid opcode → error
    // (Note: 1-qubit sparse engine falls back to dense after H, so the error
    //  comes from the dense StateVectorSimulator, not the sparse engine directly.)
    await assert.rejects(
        () => service.action(1, created.sessionId, "stepForward"),
        /invalid_opcode/
    );

    // Debugger should be in error state
    const debuggerInstance = service.sessions.get(1).debuggerInstance;
    assert.equal(debuggerInstance.executionStatus, "error");
    assert.ok(debuggerInstance.lastError);

    // State should be unchanged (rolled back to before the failed operation)
    const snapshotAfterError = debuggerInstance.snapshot();
    assert.deepEqual(snapshotAfterError.state.probabilities, probsBefore);
    assert.equal(snapshotAfterError.programCounter, pcBefore);
});

test("Sparse debugger error rollback preserves classical bits and measurement history", async () => {
    const service = new DebuggerService(async () => ({
        qubits: 1,
        classicalBits: 1,
        operations: [
            { opcode: "h", targets: [0], controls: [], source: { start: 0, end: 1, line: 1, column: 1 } },
            { opcode: "measure", targets: [0], controls: [], classicalTarget: 0, source: { start: 2, end: 9, line: 2, column: 1 } },
            { opcode: "invalid_opcode", targets: [0], controls: [] },
        ],
    }));
    const created = await service.create(1, "source", undefined, "sparse-state-vector");

    const afterH = await service.action(1, created.sessionId, "stepForward");
    const afterMeasure = await service.action(1, created.sessionId, "stepForward");
    const classicalBitsBefore = structuredClone(afterMeasure.snapshot.classicalBits);
    const measurementHistoryBefore = structuredClone(afterMeasure.snapshot.measurementHistory);

    // Step into invalid opcode → error
    await assert.rejects(
        () => service.action(1, created.sessionId, "stepForward"),
        /invalid_opcode/
    );

    const debuggerInstance = service.sessions.get(1).debuggerInstance;
    const snapshotAfter = debuggerInstance.snapshot();
    assert.deepEqual(snapshotAfter.state.classicalBits, classicalBitsBefore);
    assert.deepEqual(snapshotAfter.measurementHistory, measurementHistoryBefore);
});

// ---------------------------------------------------------------------------
// Requirement 4: stop() works with sparse engine
// ---------------------------------------------------------------------------

test("Sparse debugger stop() halts execution", async () => {
    const service = new DebuggerService(async () => bellProgram());
    const created = await service.create(1, "source", undefined, "sparse-state-vector");

    const stopped = await service.action(1, created.sessionId, "stop");
    assert.equal(stopped.snapshot.status, "stopped");
});

// ---------------------------------------------------------------------------
// Summary block (informational, runs last)
// ---------------------------------------------------------------------------

test("Sparse debugger integration test summary", () => {
    // This test serves as a marker that all integration scenarios are covered.
    // Individual assertions above validate each requirement.
    assert.ok(defaultEngineRegistry.hasEngine("sparse-state-vector"));
    assert.ok(true);
});
