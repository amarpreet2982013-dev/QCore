"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { StateVectorSimulator } = require("../../StateVectorSimulator");
const { EngineRegistry, EngineNotFoundError, EngineRegistrationError } = require("../../EngineRegistry");
const { DebuggerService } = require("../../DebuggerService");

// ---------------------------------------------------------------------------
// Registration and retrieval
// ---------------------------------------------------------------------------
test("EngineRegistry: registers and retrieves an engine", () => {
    const registry = new EngineRegistry();
    class FakeEngine {
        constructor(compiler, registry, options = {}) { this.options = options; }
    }
    registry.registerEngine("fake-engine", FakeEngine, {
        name: "Fake Engine",
        category: "test",
        capabilities: ["test-capability"],
        limits: { maxQubits: 5, maxOperations: 100, maxShots: 1000 },
        version: "0.1.0",
    });

    assert.ok(registry.hasEngine("fake-engine"));
    assert.ok(!registry.hasEngine("nonexistent"));

    const instance = registry.createEngine("fake-engine", { seed: 42 });
    assert.ok(instance instanceof FakeEngine);
    assert.equal(instance.options.seed, 42);
});

test("EngineRegistry: listEngines returns metadata for all engines", () => {
    const registry = new EngineRegistry();
    class EngineA { constructor() {} }
    class EngineB { constructor() {} }
    registry.registerEngine("engine-a", EngineA, { name: "Engine A", category: "test", capabilities: [], limits: {}, version: "1.0" });
    registry.registerEngine("engine-b", EngineB, { name: "Engine B", category: "test", capabilities: [], limits: {}, version: "2.0" });

    const engines = registry.listEngines();
    assert.equal(engines.length, 2);
    const ids = engines.map((e) => e.id).sort();
    assert.deepEqual(ids, ["engine-a", "engine-b"]);
});

test("EngineRegistry: getEngineMetadata returns correct metadata", () => {
    const registry = new EngineRegistry();
    class TestEngine { constructor() {} }
    registry.registerEngine("test-eng", TestEngine, {
        name: "Test Engine",
        category: "simulator",
        capabilities: ["cap-a", "cap-b"],
        limits: { maxQubits: 10 },
        version: "1.2.3",
    });

    const meta = registry.getEngineMetadata("test-eng");
    assert.equal(meta.id, "test-eng");
    assert.equal(meta.name, "Test Engine");
    assert.equal(meta.category, "simulator");
    assert.deepEqual(meta.capabilities, ["cap-a", "cap-b"]);
    assert.deepEqual(meta.limits, { maxQubits: 10 });
    assert.equal(meta.version, "1.2.3");
});

test("EngineRegistry: getLimits returns limits from metadata", () => {
    const registry = new EngineRegistry();
    class TestEngine { constructor() {} }
    registry.registerEngine("test-eng", TestEngine, {
        name: "Test",
        category: "test",
        capabilities: [],
        limits: { maxQubits: 7, maxOperations: 500, maxShots: 5000 },
        version: "1.0",
    });

    const limits = registry.getLimits("test-eng");
    assert.equal(limits.maxQubits, 7);
    assert.equal(limits.maxOperations, 500);
    assert.equal(limits.maxShots, 5000);
});

// ---------------------------------------------------------------------------
// Duplicate registration
// ---------------------------------------------------------------------------
test("EngineRegistry: rejects duplicate registration", () => {
    const registry = new EngineRegistry();
    class EngineA { constructor() {} }
    class EngineB { constructor() {} }
    registry.registerEngine("dup", EngineA, { name: "A", category: "test", capabilities: [], limits: {}, version: "1.0" });

    assert.throws(() => registry.registerEngine("dup", EngineB, { name: "B", category: "test", capabilities: [], limits: {}, version: "2.0" }), /already registered/);
});

test("EngineRegistry: replaceEngine replaces an existing engine", () => {
    const registry = new EngineRegistry();
    class EngineV1 { constructor() { this.v = 1; } }
    class EngineV2 { constructor() { this.v = 2; } }
    registry.registerEngine("ver", EngineV1, { name: "V1", category: "test", capabilities: [], limits: {}, version: "1.0" });

    assert.equal(registry.createEngine("ver").v, 1);
    registry.replaceEngine("ver", EngineV2, { name: "V2", category: "test", capabilities: [], limits: {}, version: "2.0" });
    assert.equal(registry.createEngine("ver").v, 2);
});

test("EngineRegistry: replaceEngine throws for unregistered engine", () => {
    const registry = new EngineRegistry();
    class EngineX { constructor() {} }
    assert.throws(() => registry.replaceEngine("missing", EngineX, {}), /not registered/);
});

// ---------------------------------------------------------------------------
// Unknown engine handling
// ---------------------------------------------------------------------------
test("EngineRegistry: createEngine throws for unknown engine", () => {
    const registry = new EngineRegistry();
    assert.throws(() => registry.createEngine("nonexistent"), /Unknown engine/);
    assert.throws(() => registry.createEngine("nonexistent"), /Registered engines/);
});

test("EngineRegistry: getEngineMetadata throws for unknown engine", () => {
    const registry = new EngineRegistry();
    assert.throws(() => registry.getEngineMetadata("missing"), /Unknown engine/);
});

test("EngineRegistry: getLimits throws for unknown engine", () => {
    const registry = new EngineRegistry();
    assert.throws(() => registry.getLimits("missing"), /Unknown engine/);
});

// ---------------------------------------------------------------------------
// State-vector engine registration
// ---------------------------------------------------------------------------
test("EngineRegistry: default registry includes state-vector engine", () => {
    const { defaultEngineRegistry } = require("../../EngineRegistry");
    assert.ok(defaultEngineRegistry.hasEngine("state-vector"));

    const meta = defaultEngineRegistry.getEngineMetadata("state-vector");
    assert.equal(meta.id, "state-vector");
    assert.equal(meta.name, "QStudio State-Vector Simulator");
    assert.ok(Array.isArray(meta.capabilities));
    assert.ok(meta.capabilities.length > 0);
    assert.ok(meta.limits.maxQubits >= 12);
});

test("EngineRegistry: createEngine('state-vector') returns a working StateVectorSimulator", () => {
    const { defaultEngineRegistry } = require("../../EngineRegistry");
    const sim = defaultEngineRegistry.createEngine("state-vector", { seed: 7, maxQubits: 5 });
    assert.ok(sim instanceof StateVectorSimulator);
    assert.equal(sim.maxQubits, 5);

    // Execute a Bell circuit through the registry-created engine
    const ir = {
        qubits: 2,
        operations: [
            { opcode: "h", targets: [0] },
            { opcode: "cx", targets: [1], controls: [0] },
        ],
    };
    return sim.runIR(ir, 1).then((result) => {
        assert.equal(result.executionMode, "unitary");
        assert.ok(Math.abs(result.probabilities["00"] - 0.5) < 1e-12);
        assert.ok(Math.abs(result.probabilities["11"] - 0.5) < 1e-12);
    });
});

// ---------------------------------------------------------------------------
// Existing StateVectorSimulator direct construction (backward compatibility)
// ---------------------------------------------------------------------------
test("StateVectorSimulator: direct construction still works", () => {
    const sim = new StateVectorSimulator();
    assert.ok(sim instanceof StateVectorSimulator);
    assert.equal(sim.maxQubits, 12);
    assert.equal(sim.memoryBudgetMB, 1024);
});

test("StateVectorSimulator: supportsGate returns correct results", () => {
    const sim = new StateVectorSimulator();
    const supported = ["h", "x", "y", "z", "s", "t", "sdg", "tdg", "rx", "ry", "rz", "u1", "u3", "cx", "cz", "ccx", "swap", "measure", "reset"];
    const unsupported = ["iswap", "ccz", "unitary", "noop"];

    for (const op of supported) {
        assert.ok(sim.supportsGate(op), `Expected ${op} to be supported`);
    }
    for (const op of unsupported) {
        assert.ok(!sim.supportsGate(op), `Expected ${op} to NOT be supported`);
    }
});

test("StateVectorSimulator: getLimits returns correct limits", () => {
    const sim = new StateVectorSimulator();
    const limits = sim.getLimits();
    assert.equal(limits.maxQubits, 12);
    assert.equal(limits.maxOperations, 10000);
    assert.equal(limits.maxShots, 100000);
    assert.equal(limits.engineType, "state-vector");
    assert.equal(limits.memoryBudgetMB, 1024);
    assert.ok(limits.maxResultAmplitudes > 0);
});

test("StateVectorSimulator: getLimits respects constructor options", () => {
    const sim = new StateVectorSimulator(undefined, undefined, { maxQubits: 20, maxOperations: 5000, maxShots: 50000, memoryBudgetMB: 2048 });
    const limits = sim.getLimits();
    assert.equal(limits.maxQubits, 20);
    assert.equal(limits.maxOperations, 5000);
    assert.equal(limits.maxShots, 50000);
    assert.equal(limits.memoryBudgetMB, 2048);
});

// ---------------------------------------------------------------------------
// Execution through the registry
// ---------------------------------------------------------------------------
test("EngineRegistry: execute circuit through registry-created state-vector engine", async () => {
    const { defaultEngineRegistry } = require("../../EngineRegistry");
    const sim = defaultEngineRegistry.createEngine("state-vector", { seed: 42, maxQubits: 10 });

    const ir = {
        qubits: 3,
        operations: [
            { opcode: "h", targets: [0] },
            { opcode: "cx", targets: [1], controls: [0] },
            { opcode: "cx", targets: [2], controls: [1] },
        ],
    };
    const result = await sim.runIR(ir, 1);
    assert.equal(result.executionMode, "unitary");
    assert.ok(Math.abs(result.probabilities["000"] - 0.5) < 1e-12);
    assert.ok(Math.abs(result.probabilities["111"] - 0.5) < 1e-12);
});

// ---------------------------------------------------------------------------
// Error propagation
// ---------------------------------------------------------------------------
test("EngineRegistry: registry errors propagate with descriptive messages", () => {
    const registry = new EngineRegistry();
    try {
        registry.createEngine("no-such-engine");
        assert.fail("Should have thrown");
    } catch (err) {
        assert.ok(err instanceof EngineNotFoundError);
        assert.ok(err.message.includes("no-such-engine"));
        assert.ok(err.message.includes("Registered engines"));
    }
});

// ---------------------------------------------------------------------------
// Compatibility with checkpoint and memory-budget behavior
// ---------------------------------------------------------------------------
test("EngineRegistry: state-vector engine from registry supports checkpoint/restore", async () => {
    const { defaultEngineRegistry } = require("../../EngineRegistry");
    const sim = defaultEngineRegistry.createEngine("state-vector", { seed: 99, maxQubits: 4, memoryBudgetMB: 100 });

    sim.initialize(4);
    sim.apply({ opcode: "h", targets: [0] });
    sim.apply({ opcode: "cx", targets: [1], controls: [0] });

    const cp = sim.captureExecutionState(1);
    assert.equal(cp.checkpoint.qubits, 4);
    assert.ok(cp.checkpoint.real instanceof Float64Array);
    assert.ok(cp.checkpoint.imaginary instanceof Float64Array);

    const sim2 = defaultEngineRegistry.createEngine("state-vector", { seed: 99, maxQubits: 4, memoryBudgetMB: 100 });
    sim2.restoreExecutionState(cp.checkpoint);
    assert.equal(sim2.qubits, 4);
    assert.deepEqual(Array.from(sim2.real), Array.from(cp.checkpoint.real));
    assert.deepEqual(Array.from(sim2.imaginary), Array.from(cp.checkpoint.imaginary));
    assert.deepEqual(sim2.probabilities(), sim.probabilities());
});

test("EngineRegistry: state-vector engine enforces memory budget", async () => {
    const { defaultEngineRegistry } = require("../../EngineRegistry");
    const sim = defaultEngineRegistry.createEngine("state-vector", { maxQubits: 28, memoryBudgetMB: 1 });

    await assert.rejects(
        sim.runIR({ qubits: 28, operations: [{ opcode: "h", targets: [0] }] }),
        /exceeds the memory budget/
    );
});

// ---------------------------------------------------------------------------
// DebuggerService with engineType parameter
// ---------------------------------------------------------------------------
test("DebuggerService: create with default engineType preserves existing behavior", async () => {
    const service = new DebuggerService();
    const created = await service.create(1, "OPENQASM 3.0;\nqubit[1] q;\nh q[0];", "openqasm3");
    assert.equal(created.totalSteps, 1);
    assert.equal(created.qubits, 1);
    assert.equal(created.snapshot.status, "idle");
});

test("DebuggerService: create with engineType='state-vector' works", async () => {
    const service = new DebuggerService();
    const created = await service.create(2, "OPENQASM 3.0;\nqubit[1] q;\nh q[0];", "openqasm3", "state-vector");
    assert.equal(created.totalSteps, 1);
    assert.equal(created.qubits, 1);
});

test("DebuggerService: create with unknown engineType throws", async () => {
    const service = new DebuggerService();
    await assert.rejects(
        service.create(3, "OPENQASM 3.0;\nqubit[1] q;\nh q[0];", "openqasm3", "nonexistent-engine"),
        /not registered/
    );
});

test("DebuggerService: existing call sites without engineType continue to work", async () => {
    // This mimics existing call sites that don't pass engineType
    const service = new DebuggerService();
    const created = await service.create(4, "OPENQASM 3.0;\nqubit[2] q;\nh q[0];\ncx q[0], q[1];", "openqasm3");
    assert.equal(created.totalSteps, 2);
    assert.equal(created.qubits, 2);
    const result = await service.action(4, created.sessionId, "run");
    assert.equal(result.snapshot.status, "completed");
});

// ---------------------------------------------------------------------------
// EngineRegistry error classes are exported
// ---------------------------------------------------------------------------
test("EngineRegistry: error classes are exported and usable", () => {
    const { EngineRegistrationError, EngineNotFoundError } = require("../../EngineRegistry");
    const regErr = new EngineRegistrationError("reg failed");
    const notFoundErr = new EngineNotFoundError("not found");
    assert.ok(regErr instanceof Error);
    assert.ok(notFoundErr instanceof Error);
    assert.equal(regErr.name, "EngineRegistrationError");
    assert.equal(notFoundErr.name, "EngineNotFoundError");
});

// ---------------------------------------------------------------------------
// recommendEngine
// ---------------------------------------------------------------------------
test("EngineRegistry: recommendEngine returns state-vector for non-Clifford circuits", () => {
    const { defaultEngineRegistry } = require("../../EngineRegistry");
    const circuit = {
        qubits: 2,
        operations: [{ opcode: "t", targets: [0] }],
    };
    assert.equal(defaultEngineRegistry.recommendEngine(circuit), "state-vector");
});

test("EngineRegistry: recommendEngine returns stabilizer for Clifford circuits", () => {
    const { defaultEngineRegistry } = require("../../EngineRegistry");
    const circuit = {
        qubits: 2,
        operations: [{ opcode: "h", targets: [0] }, { opcode: "cx", targets: [1], controls: [0] }],
    };
    assert.equal(defaultEngineRegistry.recommendEngine(circuit), "stabilizer");
});

test("EngineRegistry: recommendEngine handles missing circuit gracefully", () => {
    const { defaultEngineRegistry } = require("../../EngineRegistry");
    assert.equal(defaultEngineRegistry.recommendEngine(null), "state-vector");
    assert.equal(defaultEngineRegistry.recommendEngine({}), "state-vector");
    assert.equal(defaultEngineRegistry.recommendEngine({ operations: [] }), "state-vector");
});
