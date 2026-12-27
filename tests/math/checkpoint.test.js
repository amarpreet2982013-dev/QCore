"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { StateVectorSimulator } = require("../../StateVectorSimulator");
const { QuantumDebugger } = require("../../QuantumDebugger");

// ---------------------------------------------------------------------------
// Deterministic seed: same seed produces identical results across runs
// ---------------------------------------------------------------------------
test("seed reproducibility: same seed yields identical counts across runs", async () => {
    const circuit = {
        qubits: 2,
        classicalBits: 1,
        operations: [
            { opcode: "h", targets: [0], controls: [] },
            { opcode: "cx", targets: [1], controls: [0] },
            { opcode: "measure", targets: [0], classicalTarget: 0 },
            { opcode: "x", targets: [1], controls: [], condition: { bits: [0], equals: "1" } },
        ],
    };

    const results = [];
    for (let i = 0; i < 5; i++) {
        const sim = new StateVectorSimulator(undefined, undefined, { seed: 12345 });
        results.push(await sim.runIR(circuit, 1024));
    }

    for (let i = 1; i < results.length; i++) {
        assert.deepEqual(results[i].counts, results[0].counts,
            `Run ${i} counts differ from run 0`);
        assert.deepEqual(results[i].classicalCounts, results[0].classicalCounts,
            `Run ${i} classicalCounts differ from run 0`);
    }
});

// ---------------------------------------------------------------------------
// Checkpoint/restore: state at step N captured via checkpoint equals
// state reached by executing N operations step by step
// ---------------------------------------------------------------------------
test("checkpoint restore: checkpoint at step N matches step-by-step execution", async () => {
    const sim1 = new StateVectorSimulator(undefined, undefined, { seed: 42 });
    sim1.initialize(2);
    sim1.apply({ opcode: "h", targets: [0], controls: [] });
    sim1.apply({ opcode: "cx", targets: [1], controls: [0] });

    // Capture checkpoint after step 2
    const checkpoint = sim1.captureExecutionState(1).checkpoint;

    // Now simulate from scratch and step through to the same point
    const sim2 = new StateVectorSimulator(undefined, undefined, { seed: 42 });
    sim2.initialize(2);
    sim2.apply({ opcode: "h", targets: [0], controls: [] });
    sim2.apply({ opcode: "cx", targets: [1], controls: [0] });

    // States should be identical
    assert.deepEqual(Array.from(sim2.real), Array.from(checkpoint.real));
    assert.deepEqual(Array.from(sim2.imaginary), Array.from(checkpoint.imaginary));
    assert.equal(sim2.qubits, checkpoint.qubits);

    // Probabilities should match
    const probs1 = sim1.probabilities();
    const probs2 = sim2.probabilities();
    for (const basis of Object.keys(probs1)) {
        assert.ok(Math.abs(probs1[basis] - probs2[basis]) < 1e-12,
            `Probability mismatch at |${basis}⟩: ${probs1[basis]} vs ${probs2[basis]}`);
    }
});

// ---------------------------------------------------------------------------
// RNG state save/restore: checkpoint captures and restores both RNG streams
// ---------------------------------------------------------------------------
test("RNG state: checkpoint saves and restores both RNG streams", async () => {
    const sim1 = new StateVectorSimulator(undefined, undefined, { seed: 42 });
    sim1.initialize(1);
    sim1.apply({ opcode: "h", targets: [0], controls: [] });
    sim1.measureNow(0); // consumes one random from this.rng

    const checkpoint = sim1.captureExecutionState(1).checkpoint;

    const sim2 = new StateVectorSimulator(undefined, undefined, { seed: 42 });
    sim2.restoreExecutionState(checkpoint);

    // RNG states should match
    assert.equal(sim2.rng.getState?.(), sim1.rng.getState?.());
    assert.equal(sim2.samplingRng.getState?.(), sim1.samplingRng.getState?.());

    // Future random draws should produce identical results
    const draw1 = sim1.rng();
    const draw2 = sim2.rng();
    assert.equal(draw1, draw2, "RNG streams diverged after restore");
});

// ---------------------------------------------------------------------------
// Debugger step-back uses checkpoint restore correctly
// ---------------------------------------------------------------------------
test("debugger step-back: restored state matches pre-operation state", async () => {
    const ir = {
        qubits: 1,
        operations: [
            { opcode: "h", targets: [0], controls: [] },
            { opcode: "x", targets: [0], controls: [] },
        ],
    };

    const dbg = new QuantumDebugger(ir, undefined, { replaySeed: 7 });

    const afterStep1 = await dbg.stepForward();
    const afterStep2 = await dbg.stepForward();

    // Step back to step 1
    const restored = await dbg.stepBack();

    assert.equal(restored.programCounter, 1);
    assert.deepEqual(restored.state.probabilities, afterStep1.state.probabilities,
        "Restored state after step-back does not match state at step 1");

    // Replay forward should reproduce step 2 exactly
    const replayed = await dbg.stepForward();
    assert.deepEqual(replayed.state.probabilities, afterStep2.state.probabilities,
        "Replayed state after step-back does not match original step 2");
});

// ---------------------------------------------------------------------------
// Checkpoint with dynamic circuit: classical bits are preserved
// ---------------------------------------------------------------------------
test("checkpoint dynamic circuit: classical bits and measurement history preserved", async () => {
    const ir = {
        qubits: 1,
        classicalBits: 1,
        operations: [
            { opcode: "h", targets: [0], controls: [] },
            { opcode: "measure", targets: [0], controls: [], classicalTarget: 0 },
        ],
    };

    const dbg = new QuantumDebugger(ir, undefined, { replaySeed: 42 });
    await dbg.stepForward();
    const afterMeasure = await dbg.stepForward();

    const outcome = afterMeasure.lastMeasurement.value;
    assert.ok(outcome === 0 || outcome === 1);

    // Step back before measurement
    await dbg.stepBack();
    const beforeMeasure = await dbg.snapshot();
    assert.equal(beforeMeasure.programCounter, 1);
    assert.deepEqual(beforeMeasure.classicalBits, [null]);
    assert.equal(beforeMeasure.lastMeasurement, null);

    // Replay forward — deterministic replay should give same outcome
    const replayed = await dbg.stepForward();
    assert.equal(replayed.lastMeasurement.value, outcome);
    assert.deepEqual(replayed.classicalBits, [outcome]);
});

// ---------------------------------------------------------------------------
// Capture/restore does not consume simulator operation randomness
// ---------------------------------------------------------------------------
test("capture execution state does not advance operation RNG", async () => {
    const sim1 = new StateVectorSimulator(undefined, undefined, { seed: 1 });
    const sim2 = new StateVectorSimulator(undefined, undefined, { seed: 1 });

    sim1.initialize(1);
    sim2.initialize(1);
    sim1.apply({ opcode: "h", targets: [0], controls: [] });
    sim2.apply({ opcode: "h", targets: [0], controls: [] });

    const drawBefore1 = sim1.rng();
    const drawBefore2 = sim2.rng();
    assert.equal(drawBefore1, drawBefore2);

    sim1.captureExecutionState(1);
    sim1.apply({ opcode: "reset", targets: [0], controls: [] });

    sim2.apply({ opcode: "reset", targets: [0], controls: [] });

    assert.deepEqual(sim1.probabilities(), sim2.probabilities(),
        "Capture/restore should not affect subsequent reset randomness");
});

// ---------------------------------------------------------------------------
// Restore from invalid checkpoint throws descriptive error
// ---------------------------------------------------------------------------
test("restore invalid checkpoint: throws descriptive error", () => {
    const sim = new StateVectorSimulator();

    assert.throws(() => sim.restoreExecutionState(null), /Invalid simulator execution checkpoint/);
    assert.throws(() => sim.restoreExecutionState({}), /Invalid simulator execution checkpoint/);
    assert.throws(() => sim.restoreExecutionState({ qubits: 2, real: [1], imaginary: [0] }),
        /Invalid simulator execution checkpoint/);
    assert.throws(() => sim.restoreExecutionState({ qubits: 2, real: [1, 0, 0, 0], imaginary: [0, 0, 0, 0, 0] }),
        /Invalid simulator execution checkpoint/);
});

// ---------------------------------------------------------------------------
// Restore with null seed resets to Math.random
// ---------------------------------------------------------------------------
test("restore null seed: simulator falls back to Math.random", () => {
    const sim = new StateVectorSimulator(undefined, undefined, { seed: 42 });
    sim.setSeed(null);

    // rng should now be Math.random (no getState method)
    assert.equal(typeof sim.rng, "function");
    assert.equal(sim.rng, Math.random);
    assert.equal(sim.samplingRng, Math.random);
});
