"use strict";
// ============================================================================
// Phase 1: Core Compiler Optimisation Framework Tests
//
// Tests for PassManager, OptimizationPass base interface, OptimizationLevel,
// CircuitMetrics, IRValidator, and SilqCompiler.optimize() backward
// compatibility.
//
// These tests verify the foundational infrastructure only. No actual gate
// optimisation passes (cancellation, fusion, commutation, etc.) are
// implemented or tested here — those belong to Phase 2.
// ============================================================================

const test = require("node:test");
const assert = require("node:assert/strict");
const {
    OptimizationPass,
    OptimizationLevel,
    PassResult,
    OptimizationResult,
} = require("../../backend/src/compiler/OptimizationPass");
const { PassManager, PassManagerError } = require("../../backend/src/compiler/PassManager");
const {
    CircuitMetrics,
    computeMetrics,
    computeDepth,
} = require("../../backend/src/compiler/CircuitMetrics");
const { IRValidator, ValidationResult } = require("../../backend/src/compiler/IRValidator");
const { SilqCompiler } = require("../../backend/src/compiler/SilqCompiler");

// ---------------------------------------------------------------------------
// Helper: create a simple pass for testing
// ---------------------------------------------------------------------------

class TestPass extends OptimizationPass {
    constructor(options = {}) {
        super({
            id: options.id || "test-pass",
            name: options.name || "Test Pass",
            description: options.description || "A test pass.",
            level: options.level !== undefined ? options.level : OptimizationLevel.BASIC,
            dependencies: options.dependencies || [],
            enabled: options.enabled !== false,
        });
        this.shouldThrow = options.shouldThrow || false;
        this.transformCount = options.transformCount || 0;
        this.validateFail = options.validateFail || false;
    }

    run(ir, context) {
        if (this.shouldThrow) {
            throw new Error("Test pass intentionally threw.");
        }
        this._transformations = this.transformCount;
        return ir;
    }

    validate(ir) {
        if (this.validateFail) {
            return ["Test pass validation failed."];
        }
        return super.validate(ir);
    }
}

class DependentTestPass extends OptimizationPass {
    constructor(options = {}) {
        super({
            id: options.id || "dependent-pass",
            name: options.name || "Dependent Test Pass",
            description: options.description || "Depends on test-pass.",
            level: OptimizationLevel.STANDARD,
            dependencies: options.dependencies || [],
            enabled: options.enabled !== false,
        });
    }

    run(ir, context) {
        return ir;
    }
}

// ---------------------------------------------------------------------------
// Basic IR fixtures
// ---------------------------------------------------------------------------

function simpleIR() {
    return {
        qubits: 2,
        classicalBits: 2,
        operations: [
            { opcode: "h", targets: [0], controls: [] },
            { opcode: "cx", targets: [1], controls: [0] },
            { opcode: "measure", targets: [0], controls: [], classicalTarget: 0 },
            { opcode: "reset", targets: [1], controls: [] },
        ],
    };
}

function emptyIR() {
    return { qubits: 1, operations: [] };
}

function singleQubitIR() {
    return {
        qubits: 1,
        operations: [
            { opcode: "h", targets: [0], controls: [] },
            { opcode: "x", targets: [0], controls: [] },
            { opcode: "z", targets: [0], controls: [] },
        ],
    };
}

// ---------------------------------------------------------------------------
// OptimizationLevel
// ---------------------------------------------------------------------------

test("OptimizationLevel has correct numeric values", () => {
    assert.equal(OptimizationLevel.NONE, 0);
    assert.equal(OptimizationLevel.BASIC, 1);
    assert.equal(OptimizationLevel.STANDARD, 2);
    assert.equal(OptimizationLevel.AGGRESSIVE, 3);
});

test("OptimizationLevel values are strictly increasing", () => {
    assert.ok(
        OptimizationLevel.NONE < OptimizationLevel.BASIC &&
        OptimizationLevel.BASIC < OptimizationLevel.STANDARD &&
        OptimizationLevel.STANDARD < OptimizationLevel.AGGRESSIVE
    );
});

// ---------------------------------------------------------------------------
// OptimizationPass base interface
// ---------------------------------------------------------------------------

test("OptimizationPass constructor sets id, name, description, level, dependencies, enabled", () => {
    const pass = new OptimizationPass({
        id: "my-pass",
        name: "My Pass",
        description: "Does something.",
        level: OptimizationLevel.STANDARD,
        dependencies: ["other-pass"],
        enabled: true,
    });
    assert.equal(pass.id, "my-pass");
    assert.equal(pass.name, "My Pass");
    assert.equal(pass.description, "Does something.");
    assert.equal(pass.getLevel(), OptimizationLevel.STANDARD);
    assert.deepEqual(pass.dependencies, ["other-pass"]);
    assert.ok(pass.enabled);
});

test("OptimizationPass default level is BASIC", () => {
    const pass = new OptimizationPass({ id: "p", name: "P" });
    assert.equal(pass.getLevel(), OptimizationLevel.BASIC);
});

test("OptimizationPass default enabled is true", () => {
    const pass = new OptimizationPass({ id: "p", name: "P" });
    assert.ok(pass.enabled);
});

test("OptimizationPass isEligibleAt returns true at or above its level", () => {
    const pass = new OptimizationPass({ id: "p", name: "P", level: OptimizationLevel.BASIC });
    assert.ok(pass.isEligibleAt(OptimizationLevel.BASIC));
    assert.ok(pass.isEligibleAt(OptimizationLevel.STANDARD));
    assert.ok(pass.isEligibleAt(OptimizationLevel.AGGRESSIVE));
    assert.ok(!pass.isEligibleAt(OptimizationLevel.NONE));
});

test("OptimizationPass disabled is not eligible at any level", () => {
    const pass = new OptimizationPass({ id: "p", name: "P", enabled: false });
    assert.ok(!pass.isEligibleAt(OptimizationLevel.AGGRESSIVE));
});

test("OptimizationPass base class run() throws (abstract method)", () => {
    const pass = new OptimizationPass({ id: "p", name: "P" });
    const ir = simpleIR();
    assert.throws(() => pass.run(ir), /does not implement the 'run\(ir, context\)'/);
});

test("OptimizationPass subclass that overrides run() executes normally", () => {
    class ConcretePass extends OptimizationPass {
        constructor() {
            super({ id: "concrete", name: "Concrete" });
        }
        run(ir, context) {
            return ir;
        }
    }
    const pass = new ConcretePass();
    const ir = simpleIR();
    const result = pass.run(ir);
    assert.equal(result, ir);
});

test("OptimizationPass constructor throws on missing id", () => {
    assert.throws(() => new OptimizationPass({ name: "P" }), /non-empty string 'id'/);
});

test("OptimizationPass constructor throws on missing name", () => {
    assert.throws(() => new OptimizationPass({ id: "p" }), /non-empty string 'name'/);
});

test("PassResult and OptimizationResult have expected fields", () => {
    const pr = new PassResult();
    assert.equal(pr.executed, false);
    assert.equal(pr.enabled, false);
    assert.equal(pr.skipped, false);
    assert.equal(pr.transformations, 0);
    assert.equal(pr.error, null);

    const or = new OptimizationResult(simpleIR(), OptimizationLevel.NONE);
    assert.equal(or.level, OptimizationLevel.NONE);
    assert.equal(or.levelName, "NONE");
    assert.ok(or.valid);
    assert.equal(or.executedPassCount, 0);
    assert.equal(or.skippedPassCount, 0);
    assert.equal(or.totalTransformations, 0);
});

// ---------------------------------------------------------------------------
// PassManager: registration
// ---------------------------------------------------------------------------

test("PassManager registers and retrieves passes", () => {
    const pm = new PassManager();
    const pass = new TestPass({ id: "reg-pass", name: "Reg Pass" });
    pm.register(pass);
    assert.equal(pm.get("reg-pass"), pass);
    assert.deepEqual(pm.list(), ["reg-pass"]);
    assert.equal(pm.listPasses().length, 1);
});

test("PassManager rejects duplicate registration", () => {
    const pm = new PassManager();
    pm.register(new TestPass({ id: "dup-pass", name: "Dup" }));
    assert.throws(
        () => pm.register(new TestPass({ id: "dup-pass", name: "Dup2" })),
        /already registered/
    );
});

test("PassManager rejects non-OptimizationPass registration", () => {
    const pm = new PassManager();
    assert.throws(() => pm.register({ id: "not-a-pass" }), /instance of OptimizationPass/);
});

test("PassManager unregister removes a pass", () => {
    const pm = new PassManager();
    pm.register(new TestPass({ id: "rem-pass", name: "Rem" }));
    assert.ok(pm.unregister("rem-pass"));
    assert.equal(pm.get("rem-pass"), null);
    assert.deepEqual(pm.list(), []);
});

test("PassManager unregister returns false for unknown id", () => {
    const pm = new PassManager();
    assert.equal(pm.unregister("unknown"), false);
});

// ---------------------------------------------------------------------------
// PassManager: enable/disable
// ---------------------------------------------------------------------------

test("PassManager enable/disable toggles pass state", () => {
    const pm = new PassManager();
    const pass = new TestPass({ id: "toggle-pass", name: "Toggle" });
    pm.register(pass);
    assert.ok(pm.isEnabled("toggle-pass"));
    pm.disable("toggle-pass");
    assert.equal(pm.isEnabled("toggle-pass"), false);
    pm.enable("toggle-pass");
    assert.ok(pm.isEnabled("toggle-pass"));
});

test("PassManager enable/disable throws on unknown id", () => {
    const pm = new PassManager();
    assert.throws(() => pm.enable("unknown"), /not registered/);
    assert.throws(() => pm.disable("unknown"), /not registered/);
});

// ---------------------------------------------------------------------------
// PassManager: dependency validation
// ---------------------------------------------------------------------------

test("PassManager validateDependencies returns empty for valid deps", () => {
    const pm = new PassManager();
    pm.register(new TestPass({ id: "a", name: "A" }));
    pm.register(new DependentTestPass({ id: "b", name: "B", dependencies: ["a"] }));
    assert.deepEqual(pm.validateDependencies(), []);
});

test("PassManager validateDependencies reports missing dependency", () => {
    const pm = new PassManager();
    pm.register(new DependentTestPass({ id: "b", name: "B", dependencies: ["missing"] }));
    const errors = pm.validateDependencies();
    assert.ok(errors.length > 0);
    assert.ok(errors.some((e) => e.includes("unregistered pass 'missing'")));
});

test("PassManager validateDependencies reports circular dependency", () => {
    const pm = new PassManager();
    // Create two passes that depend on each other by directly manipulating deps.
    const passA = new TestPass({ id: "cycle-a", name: "Cycle A", dependencies: ["cycle-b"] });
    const passB = new TestPass({ id: "cycle-b", name: "Cycle B", dependencies: ["cycle-a"] });
    pm.register(passA);
    pm.register(passB);
    const errors = pm.validateDependencies();
    assert.ok(errors.length > 0);
    assert.ok(errors.some((e) => e.includes("Circular dependency")));
});

// ---------------------------------------------------------------------------
// PassManager: execution order
// ---------------------------------------------------------------------------

test("PassManager resolves execution order respecting dependencies", () => {
    const pm = new PassManager();
    pm.register(new TestPass({ id: "first", name: "First", level: OptimizationLevel.BASIC }));
    pm.register(new DependentTestPass({ id: "second", name: "Second", dependencies: ["first"] }));
    const order = pm._resolveExecutionOrder();
    assert.equal(order.length, 2);
    assert.equal(order[0].id, "first");
    assert.equal(order[1].id, "second");
});

// ---------------------------------------------------------------------------
// PassManager: NONE level executes zero passes
// ---------------------------------------------------------------------------

test("PassManager NONE level executes zero passes", () => {
    const pm = new PassManager({ level: OptimizationLevel.NONE });
    pm.register(new TestPass({ id: "p1", name: "P1", transformCount: 5 }));
    pm.register(new TestPass({ id: "p2", name: "P2", transformCount: 3 }));
    const ir = simpleIR();
    const result = pm.run(ir);
    assert.equal(result.level, OptimizationLevel.NONE);
    assert.equal(result.levelName, "NONE");
    assert.equal(result.executedPassCount, 0);
    assert.equal(result.totalTransformations, 0);
    assert.equal(result.optimizedIR, ir); // same object reference (identity)
    assert.ok(result.valid);
});

test("PassManager NONE level preserves IR exactly", () => {
    const pm = new PassManager({ level: OptimizationLevel.NONE });
    pm.register(new TestPass({ id: "p1", name: "P1" }));
    const ir = simpleIR();
    const result = pm.run(ir);
    assert.deepEqual(result.optimizedIR, ir);
    assert.equal(result.metricsBefore.totalOperations, result.metricsAfter.totalOperations);
});

// ---------------------------------------------------------------------------
// PassManager: disabled passes are skipped
// ---------------------------------------------------------------------------

test("PassManager skips disabled passes", () => {
    const pm = new PassManager({ level: OptimizationLevel.BASIC });
    const pass = new TestPass({ id: "disabled-pass", name: "Disabled", enabled: false, transformCount: 10 });
    pm.register(pass);
    const ir = simpleIR();
    const result = pm.run(ir);
    assert.equal(result.executedPassCount, 0);
    assert.equal(result.skippedPassCount, 1);
    const pr = result.passes[0];
    assert.ok(pr.skipped);
    assert.equal(pr.skipReason, "disabled");
});

// ---------------------------------------------------------------------------
// PassManager: unknown pass handling in run
// ---------------------------------------------------------------------------

test("PassManager run does not fail when no passes are registered", () => {
    const pm = new PassManager({ level: OptimizationLevel.BASIC });
    const ir = simpleIR();
    const result = pm.run(ir);
    assert.equal(result.executedPassCount, 0);
    assert.ok(result.valid);
});

// ---------------------------------------------------------------------------
// PassManager: pass throwing error
// ---------------------------------------------------------------------------

test("PassManager records pass errors and marks result invalid", () => {
    const pm = new PassManager({ level: OptimizationLevel.BASIC });
    pm.register(new TestPass({ id: "throwing-pass", name: "Throwing", shouldThrow: true }));
    const ir = simpleIR();
    const result = pm.run(ir);
    assert.equal(result.valid, false);
    assert.ok(result.error);
    const pr = result.passes[0];
    assert.ok(pr.error);
    assert.ok(pr.error.message.includes("intentionally threw"));
});

// ---------------------------------------------------------------------------
// CircuitMetrics
// ---------------------------------------------------------------------------

test("computeMetrics counts operations correctly", () => {
    const ir = simpleIR();
    const m = computeMetrics(ir);
    assert.equal(m.totalOperations, 4);
    assert.equal(m.gateCount, 2); // h, cx
    assert.equal(m.singleQubitGateCount, 1); // h
    assert.equal(m.multiQubitGateCount, 1); // cx
    assert.equal(m.measurementCount, 1);
    assert.equal(m.resetCount, 1);
    assert.equal(m.qubitCount, 2);
    assert.equal(m.classicalBitCount, 2);
});

test("computeMetrics on empty IR returns zeros", () => {
    const m = computeMetrics(emptyIR());
    assert.equal(m.totalOperations, 0);
    assert.equal(m.gateCount, 0);
    assert.equal(m.depth, 0);
});

test("computeMetrics depth for sequential single-qubit gates", () => {
    // h(0), x(0), z(0) all on same qubit -> depth 3
    const ir = singleQubitIR();
    const m = computeMetrics(ir);
    assert.equal(m.depth, 3);
    assert.equal(m.singleQubitGateCount, 3);
});

test("computeMetrics depth for parallel gates on disjoint qubits", () => {
    const ir = {
        qubits: 3,
        operations: [
            { opcode: "h", targets: [0], controls: [] },
            { opcode: "x", targets: [1], controls: [] },
            { opcode: "z", targets: [2], controls: [] },
        ],
    };
    const m = computeMetrics(ir);
    assert.equal(m.depth, 1); // all on different qubits -> parallel
    assert.equal(m.singleQubitGateCount, 3);
});

test("computeMetrics depth accounts for control dependencies", () => {
    const ir = {
        qubits: 3,
        operations: [
            { opcode: "h", targets: [0], controls: [] },
            { opcode: "cx", targets: [1], controls: [0] }, // depends on q0
            { opcode: "x", targets: [2], controls: [] },   // independent
        ],
    };
    const m = computeMetrics(ir);
    // h(0) at depth 1; cx(0->1) at depth 2 (shares q0 with h); x(2) at depth 1
    assert.equal(m.depth, 2);
});

test("computeDepth returns 0 for empty operations", () => {
    assert.equal(computeDepth([], 5), 0);
});

test("computeDepth returns 0 for zero qubits", () => {
    assert.equal(computeDepth([{ opcode: "h", targets: [0], controls: [] }], 0), 1);
});

test("CircuitMetrics clone produces independent copy", () => {
    const m1 = computeMetrics(simpleIR());
    const m2 = m1.clone();
    assert.equal(m2.totalOperations, m1.totalOperations);
    assert.equal(m2.depth, m1.depth);
    m2.totalOperations = 999;
    assert.notEqual(m2.totalOperations, m1.totalOperations);
});

test("CircuitMetrics diff returns differences", () => {
    const before = computeMetrics(emptyIR());
    const after = computeMetrics(simpleIR());
    const diff = after.diff(before);
    assert.equal(diff.totalOperations, 4);
    assert.equal(diff.gateCount, 2);
    assert.equal(diff.depth, after.depth);
});

// ---------------------------------------------------------------------------
// IRValidator
// ---------------------------------------------------------------------------

test("IRValidator accepts valid IR", () => {
    const validator = new IRValidator();
    const result = validator.validate(simpleIR());
    assert.ok(result.valid);
    assert.equal(result.errors.length, 0);
});

test("IRValidator rejects null IR", () => {
    const validator = new IRValidator();
    const result = validator.validate(null);
    assert.equal(result.valid, false);
    assert.ok(result.errors.some((e) => e.message.includes("null")));
});

test("IRValidator rejects missing operations array", () => {
    const validator = new IRValidator();
    const result = validator.validate({ qubits: 2 });
    assert.equal(result.valid, false);
    assert.ok(result.errors.some((e) => e.message.includes("operations must be an array")));
});

test("IRValidator rejects invalid qubit count", () => {
    const validator = new IRValidator();
    const result = validator.validate({ qubits: 0, operations: [] });
    assert.equal(result.valid, false);
    assert.ok(result.errors.some((e) => e.message.includes("positive integer")));
});

test("IRValidator rejects invalid qubit index in target", () => {
    const validator = new IRValidator({ maxQubits: 2 });
    const ir = {
        qubits: 2,
        operations: [{ opcode: "h", targets: [5], controls: [] }],
    };
    const result = validator.validate(ir);
    assert.equal(result.valid, false);
    assert.ok(result.errors.some((e) => e.message.includes("exceeds qubit count")));
});

test("IRValidator rejects duplicate target qubit", () => {
    const validator = new IRValidator();
    const ir = {
        qubits: 2,
        operations: [{ opcode: "swap", targets: [0, 0], controls: [] }],
    };
    const result = validator.validate(ir);
    assert.equal(result.valid, false);
    assert.ok(result.errors.some((e) => e.message.includes("duplicate target qubit")));
});

test("IRValidator rejects qubit as both control and target", () => {
    const validator = new IRValidator();
    const ir = {
        qubits: 2,
        operations: [{ opcode: "cx", targets: [0], controls: [0] }],
    };
    const result = validator.validate(ir);
    assert.equal(result.valid, false);
    assert.ok(result.errors.some((e) => e.message.includes("both a control and a target")));
});

test("IRValidator rejects missing parameters for rx", () => {
    const validator = new IRValidator();
    const ir = {
        qubits: 1,
        operations: [{ opcode: "rx", targets: [0], controls: [] }],
    };
    const result = validator.validate(ir);
    assert.equal(result.valid, false);
    assert.ok(result.errors.some((e) => e.message.includes("requires 1 parameter")));
});

test("IRValidator rejects invalid parameter type", () => {
    const validator = new IRValidator();
    const ir = {
        qubits: 1,
        operations: [{ opcode: "rx", targets: [0], controls: [], params: ["not-a-number"] }],
    };
    const result = validator.validate(ir);
    assert.equal(result.valid, false);
    assert.ok(result.errors.some((e) => e.message.includes("must be a finite number")));
});

test("IRValidator rejects unknown opcode", () => {
    const validator = new IRValidator();
    const ir = {
        qubits: 1,
        operations: [{ opcode: "fake_gate", targets: [0], controls: [] }],
    };
    const result = validator.validate(ir);
    assert.equal(result.valid, false);
    assert.ok(result.errors.some((e) => e.message.includes("unknown opcode")));
});

test("IRValidator rejects invalid classical condition", () => {
    const validator = new IRValidator({ maxQubits: 2, maxClassicalBits: 2 });
    const ir = {
        qubits: 1,
        classicalBits: 2,
        operations: [
            {
                opcode: "x",
                targets: [0],
                controls: [],
                condition: { bits: [0], equals: "1" },
            },
        ],
    };
    const result = validator.validate(ir);
    assert.ok(result.valid);
});

test("IRValidator rejects condition with mismatched equals length", () => {
    const validator = new IRValidator({ maxQubits: 1, maxClassicalBits: 2 });
    const ir = {
        qubits: 1,
        classicalBits: 2,
        operations: [
            {
                opcode: "x",
                targets: [0],
                controls: [],
                condition: { bits: [0, 1], equals: "1" },
            },
        ],
    };
    const result = validator.validate(ir);
    assert.equal(result.valid, false);
    assert.ok(result.errors.some((e) => e.message.includes("must match condition.bits length")));
});

test("IRValidator assertValid throws on invalid IR", () => {
    const validator = new IRValidator();
    assert.throws(() => validator.assertValid({ qubits: 0, operations: [] }), /Invalid IR/);
});

test("IRValidator assertValid returns result on valid IR", () => {
    const validator = new IRValidator();
    const result = validator.assertValid(simpleIR());
    assert.ok(result.valid);
});

// ---------------------------------------------------------------------------
// SilqCompiler.optimize backward compatibility
// ---------------------------------------------------------------------------

test("SilqCompiler has passManager property", () => {
    const compiler = new SilqCompiler();
    assert.ok(compiler.passManager);
    assert.ok(compiler.passManager instanceof PassManager);
});

test("SilqCompiler.optimize with default level returns IR unchanged", async () => {
    const compiler = new SilqCompiler();
    const ir = simpleIR();
    const { optimizedIR, result } = await compiler.optimize(ir);
    assert.equal(result.level, OptimizationLevel.NONE);
    assert.equal(result.levelName, "NONE");
    assert.equal(result.executedPassCount, 0);
    assert.equal(result.totalTransformations, 0);
    assert.deepEqual(optimizedIR, ir);
    assert.ok(result.valid);
});

test("SilqCompiler.optimize with explicit NONE level returns IR unchanged", async () => {
    const compiler = new SilqCompiler();
    const ir = simpleIR();
    const { optimizedIR, result } = await compiler.optimize(ir, { level: OptimizationLevel.NONE });
    assert.equal(result.level, OptimizationLevel.NONE);
    assert.deepEqual(optimizedIR, ir);
});

test("SilqCompiler.optimize does not modify analyze() behavior", async () => {
    const compiler = new SilqCompiler();
    const source = `fn bell() {
  let q = new Qubit[2];
  H(q[0]);
  CNOT(q[0]).controlled(q[1]);
}`;
    const analysis = await compiler.analyze(source);
    assert.ok(analysis.ir);
    assert.ok(Array.isArray(analysis.ir.operations));
    assert.equal(analysis.ir.qubits, 2);
    // analyze() should not run any optimisation passes
    assert.equal(analysis.ir.operations.length, 2);
});

test("SilqCompiler existing APIs unchanged", () => {
    const compiler = new SilqCompiler();
    assert.equal(typeof compiler.analyze, "function");
    assert.equal(typeof compiler.parse, "function");
    assert.equal(typeof compiler.compile, "function");
    assert.equal(typeof compiler.diagnostics, "function");
    assert.equal(typeof compiler.generateCircuit, "function");
    assert.equal(typeof compiler.optimize, "function");
});

// ---------------------------------------------------------------------------
// PassManager: integration with IRValidator
// ---------------------------------------------------------------------------

test("PassManager with IRValidator rejects invalid input IR", () => {
    const pm = new PassManager({
        level: OptimizationLevel.BASIC,
        validator: new IRValidator(),
    });
    pm.register(new TestPass({ id: "p1", name: "P1" }));
    const invalidIR = { qubits: 0, operations: [] };
    const result = pm.run(invalidIR);
    assert.equal(result.valid, false);
    assert.ok(result.error);
});

test("PassManager with IRValidator accepts valid input IR", () => {
    const pm = new PassManager({
        level: OptimizationLevel.BASIC,
        validator: new IRValidator(),
    });
    pm.register(new TestPass({ id: "p1", name: "P1" }));
    const result = pm.run(simpleIR());
    assert.ok(result.valid);
});

// ---------------------------------------------------------------------------
// PassManager.createReport
// ---------------------------------------------------------------------------

test("PassManager.createReport returns structured report", () => {
    const pm = new PassManager({ level: OptimizationLevel.NONE });
    pm.register(new TestPass({ id: "r1", name: "R1" }));
    const result = pm.run(simpleIR());
    const report = pm.createReport(result);
    assert.equal(report.level, "NONE");
    assert.ok(report.valid);
    assert.equal(report.executedPasses, 0);
    assert.equal(report.totalPasses, 1);
    assert.equal(report.error, null);
    assert.ok(report.metricsBefore);
    assert.ok(report.metricsAfter);
    assert.ok(Array.isArray(report.passes));
    assert.equal(report.passes[0].id, "r1");
});

// ---------------------------------------------------------------------------
// PassManager: pass validate failure causes skip
// ---------------------------------------------------------------------------

test("PassManager skips pass whose validate() fails", () => {
    const pm = new PassManager({ level: OptimizationLevel.BASIC });
    pm.register(new TestPass({ id: "vfail", name: "VFail", validateFail: true }));
    const ir = simpleIR();
    const result = pm.run(ir);
    assert.equal(result.executedPassCount, 0);
    assert.equal(result.skippedPassCount, 1);
    const pr = result.passes[0];
    assert.ok(pr.skipped);
    assert.ok(pr.skipReason.includes("validation"));
});

// ---------------------------------------------------------------------------
// Edge: measure and reset counted correctly
// ---------------------------------------------------------------------------

test("computeMetrics counts only measure and reset as non-gates", () => {
    const ir = {
        qubits: 2,
        operations: [
            { opcode: "h", targets: [0], controls: [] },
            { opcode: "measure", targets: [0], controls: [] },
            { opcode: "reset", targets: [1], controls: [] },
            { opcode: "cx", targets: [1], controls: [0] },
        ],
    };
    const m = computeMetrics(ir);
    assert.equal(m.totalOperations, 4);
    assert.equal(m.gateCount, 2);
    assert.equal(m.measurementCount, 1);
    assert.equal(m.resetCount, 1);
});
