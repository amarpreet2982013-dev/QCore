"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const qcore = require("../");

test("root entry point exports organized public API groups", () => {
    assert.ok(qcore.simulators);
    assert.ok(qcore.registry);
    assert.ok(qcore.noise);
    assert.ok(qcore.debugging);
    assert.ok(qcore.compiler);
    assert.ok(qcore.languages);
    assert.ok(qcore.utilities);
});

test("unsupported root export reports a clear error", () => {
    assert.throws(
        () => qcore.notAQCoreExport,
        /Unsupported QCore export: 'notAQCoreExport'/,
    );
});

test("constructs the state-vector simulator", () => {
    const sim = new qcore.StateVectorSimulator({ seed: 42, maxQubits: 2 });
    assert.equal(sim.getLimits().engineType, "state-vector");
});

test("constructs the density-matrix simulator", () => {
    const sim = new qcore.DensityMatrixSimulator({ seed: 42, maxQubits: 2 });
    assert.equal(sim.getLimits().engineType, "density-matrix");
});

test("constructs the stabilizer simulator", () => {
    const sim = new qcore.StabilizerSimulator({ seed: 42, maxQubits: 2 });
    assert.equal(sim.getLimits().engineType, "stabilizer");
});

test("constructs the sparse state-vector simulator", () => {
    const sim = new qcore.SparseStateVectorSimulator({ seed: 42, maxQubits: 2 });
    assert.equal(sim.getLimits().engineType, "sparse-state-vector");
});

test("accesses the built-in engine registry", () => {
    assert.ok(qcore.defaultEngineRegistry instanceof qcore.EngineRegistry);
    assert.deepEqual(
        qcore.defaultEngineRegistry.listEngines().map((entry) => entry.id).sort(),
        ["density-matrix", "sparse-state-vector", "stabilizer", "state-vector"],
    );
});

test("accesses supported noise models", () => {
    assert.ok(new qcore.BitFlipChannel({ p: 0.1 }) instanceof qcore.NoiseModel);
    assert.ok(new qcore.PhaseFlipChannel({ p: 0.1 }) instanceof qcore.NoiseModel);
    assert.ok(new qcore.DepolarizingChannel({ p: 0.1 }) instanceof qcore.NoiseModel);
    assert.ok(new qcore.AmplitudeDampingChannel({ gamma: 0.1 }) instanceof qcore.NoiseModel);
});

test("accesses compiler and language exports", () => {
    assert.ok(new qcore.SilqCompiler());
    assert.ok(qcore.defaultLanguageRegistry.has("openqasm2"));
    assert.ok(qcore.defaultLanguageRegistry.has("openqasm3"));
    assert.ok(qcore.defaultLanguageRegistry.has("qsharp"));
    assert.ok(qcore.defaultLanguageRegistry.has("quil"));
    assert.ok(qcore.defaultLanguageRegistry.has("silq"));
});

test("exposes shared compiler utilities", () => {
    const ir = qcore.circuitModelToIR({
        qubits: 1,
        operations: [{ gate: "H", targets: [0] }],
    });
    assert.equal(ir.operations[0].opcode, "h");
    assert.ok(qcore.IRValidator);
    assert.ok(qcore.evaluateAngleTokens);
});

test("root import does not require Electron or React", () => {
    const loaded = Object.keys(require.cache);
    assert.ok(!loaded.some((entry) => /(?:^|[\\/])electron(?:[\\/]|$)/i.test(entry)));
    assert.ok(!loaded.some((entry) => /(?:^|[\\/])react(?:[\\/]|$)/i.test(entry)));
});
