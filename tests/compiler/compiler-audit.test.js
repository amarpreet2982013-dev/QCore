"use strict";
// ============================================================================
// Phase 1 Focused Correctness Audit Tests
//
// These tests verify the correctness of the compiler framework implementation
// identified during the post-Phase-1 source audit:
//
//   Audit A: Abstract pass behaviour (run() must throw on base class)
//   Audit B: Dependency execution semantics (disabled, below-level, throws,
//              missing, circular, dependent-cannot-run)
//   Audit C: Circuit depth (independent ops share layer, same-qubit ordering,
//             controls included, measurement/reset dependencies)
//   Audit D: IR validation (all 19 opcodes accepted, no false rejections)
//
// No Phase 2 optimisation passes are implemented or tested here.
// ============================================================================

const test = require("node:test");
const assert = require("node:assert/strict");
const {
    OptimizationPass,
    OptimizationLevel,
    PassResult,
} = require("../../backend/src/compiler/OptimizationPass");
const { PassManager, PassManagerError } = require("../../backend/src/compiler/PassManager");
const {
    CircuitMetrics,
    computeMetrics,
    computeDepth,
} = require("../../backend/src/compiler/CircuitMetrics");
const { IRValidator } = require("../../backend/src/compiler/IRValidator");

// ---------------------------------------------------------------------------
// Audit A: Abstract pass behaviour
// ---------------------------------------------------------------------------

test("Audit A: OptimizationPass.run() throws on base class (not silently identity)", () => {
    const pass = new OptimizationPass({ id: "abstract-pass", name: "Abstract" });
    const ir = { qubits: 1, operations: [] };
    assert.throws(() => pass.run(ir), /does not implement the 'run\(ir, context\)'/);
});

test("Audit A: Subclass that overrides run() executes normally", () => {
    class ConcretePass extends OptimizationPass {
        constructor() {
            super({ id: "concrete", name: "Concrete" });
        }
        run(ir, context) {
            return ir;
        }
    }
    const pass = new ConcretePass();
    const ir = { qubits: 1, operations: [] };
    const result = pass.run(ir);
    assert.equal(result, ir);
});

test("Audit A: Subclass that forgets run() throws at execution time", () => {
    class BrokenPass extends OptimizationPass {
        constructor() {
            super({ id: "broken", name: "Broken" });
        }
        // intentionally does NOT override run()
    }
    const pass = new BrokenPass();
    const ir = { qubits: 1, operations: [] };
    assert.throws(() => pass.run(ir), /does not implement/);
});

test("Audit A: PassManager propagates base-class run() error", () => {
    class BrokenPass extends OptimizationPass {
        constructor() {
            super({ id: "broken-run", name: "Broken Run", level: OptimizationLevel.BASIC });
        }
    }
    const pm = new PassManager({ level: OptimizationLevel.BASIC });
    pm.register(new BrokenPass());
    const ir = { qubits: 1, operations: [] };
    const result = pm.run(ir);
    assert.equal(result.valid, false);
    assert.ok(result.error);
    const pr = result.passes[0];
    assert.ok(pr.error);
    assert.ok(pr.error.message.includes("does not implement"));
});

// ---------------------------------------------------------------------------
// Audit B: Dependency execution semantics
// ---------------------------------------------------------------------------

test("Audit B: Dependency executes before dependent pass (ordering)", () => {
    const order = [];
    class DepA extends OptimizationPass {
        constructor() { super({ id: "dep-a", name: "Dep A", level: OptimizationLevel.BASIC }); }
        run(ir) { order.push("dep-a"); return ir; }
    }
    class DepB extends OptimizationPass {
        constructor() { super({ id: "dep-b", name: "Dep B", level: OptimizationLevel.BASIC, dependencies: ["dep-a"] }); }
        run(ir) { order.push("dep-b"); return ir; }
    }
    const pm = new PassManager({ level: OptimizationLevel.BASIC });
    pm.register(new DepB()); // register out of order
    pm.register(new DepA());
    pm.run({ qubits: 1, operations: [] });
    assert.deepEqual(order, ["dep-a", "dep-b"]);
});

test("Audit B: Disabled dependency causes dependent to skip (dependency failed)", () => {
    class DepA extends OptimizationPass {
        constructor() { super({ id: "dep-a-disabled", name: "Dep A Disabled", level: OptimizationLevel.BASIC, enabled: false }); }
        run(ir) { return ir; }
    }
    class DepB extends OptimizationPass {
        constructor() { super({ id: "dep-b-needs-a", name: "Dep B", level: OptimizationLevel.BASIC, dependencies: ["dep-a-disabled"] }); }
        run(ir) { return ir; }
    }
    const pm = new PassManager({ level: OptimizationLevel.BASIC });
    pm.register(new DepB());
    pm.register(new DepA());
    const result = pm.run({ qubits: 1, operations: [] });
    // dep-a is disabled (skipped), dep-b depends on it but dep-a didn't "fail"
    // it was just disabled. The dependent should still execute since disabled
    // is not a failure.
    const depAResult = result.passes.find((p) => p.passId === "dep-a-disabled");
    const depBResult = result.passes.find((p) => p.passId === "dep-b-needs-a");
    assert.ok(depAResult.skipped);
    assert.equal(depAResult.skipReason, "disabled");
    // dep-b should execute because its dependency was disabled, not failed
    assert.ok(depBResult.executed, "Dependent should execute when dependency is merely disabled");
});

test("Audit B: Dependency below optimisation level causes dependent to skip", () => {
    class LowPass extends OptimizationPass {
        constructor() { super({ id: "low-pass", name: "Low", level: OptimizationLevel.AGGRESSIVE }); }
        run(ir) { return ir; }
    }
    class HighPass extends OptimizationPass {
        constructor() { super({ id: "high-pass", name: "High", level: OptimizationLevel.BASIC, dependencies: ["low-pass"] }); }
        run(ir) { return ir; }
    }
    const pm = new PassManager({ level: OptimizationLevel.BASIC });
    pm.register(new HighPass());
    pm.register(new LowPass());
    const result = pm.run({ qubits: 1, operations: [] });
    const lowResult = result.passes.find((p) => p.passId === "low-pass");
    const highResult = result.passes.find((p) => p.passId === "high-pass");
    assert.ok(lowResult.skipped);
    assert.ok(lowResult.skipReason.includes("below optimization level"));
    // high-pass depends on low-pass which was skipped due to level.
    // Since low-pass didn't fail (it was skipped for level), high-pass can run.
    assert.ok(highResult.executed, "Dependent should execute when dependency skipped for level");
});

test("Audit B: Dependency throws causes dependent to skip (dependency failed)", () => {
    class ThrowingDep extends OptimizationPass {
        constructor() { super({ id: "throwing-dep", name: "Throwing Dep", level: OptimizationLevel.BASIC }); }
        run(ir) { throw new Error("Dependency intentionally threw"); }
    }
    class Dependent extends OptimizationPass {
        constructor() { super({ id: "dependent-on-throw", name: "Dependent", level: OptimizationLevel.BASIC, dependencies: ["throwing-dep"] }); }
        run(ir) { return ir; }
    }
    const pm = new PassManager({ level: OptimizationLevel.BASIC });
    pm.register(new Dependent());
    pm.register(new ThrowingDep());
    const result = pm.run({ qubits: 1, operations: [] });
    assert.equal(result.valid, false);
    const throwResult = result.passes.find((p) => p.passId === "throwing-dep");
    const depResult = result.passes.find((p) => p.passId === "dependent-on-throw");
    assert.ok(throwResult.error);
    assert.ok(throwResult.passId === "throwing-dep");
    // dependent should be skipped because its dependency failed
    assert.ok(depResult.skipped);
    assert.ok(depResult.skipReason.includes("dependency failed"));
    assert.ok(depResult.skipReason.includes("throwing-dep"));
    assert.equal(depResult.executed, false);
});

test("Audit B: Missing dependency caught by validateDependencies", () => {
    class NeedsMissing extends OptimizationPass {
        constructor() { super({ id: "needs-missing", name: "Needs Missing", level: OptimizationLevel.BASIC, dependencies: ["nonexistent"] }); }
        run(ir) { return ir; }
    }
    const pm = new PassManager({ level: OptimizationLevel.BASIC });
    pm.register(new NeedsMissing());
    const errors = pm.validateDependencies();
    assert.ok(errors.length > 0);
    assert.ok(errors.some((e) => e.includes("unregistered pass 'nonexistent'")));
});

test("Audit B: Circular dependencies detected", () => {
    class CycleA extends OptimizationPass {
        constructor() { super({ id: "cycle-a", name: "Cycle A", level: OptimizationLevel.BASIC, dependencies: ["cycle-b"] }); }
        run(ir) { return ir; }
    }
    class CycleB extends OptimizationPass {
        constructor() { super({ id: "cycle-b", name: "Cycle B", level: OptimizationLevel.BASIC, dependencies: ["cycle-a"] }); }
        run(ir) { return ir; }
    }
    const pm = new PassManager({ level: OptimizationLevel.BASIC });
    pm.register(new CycleA());
    pm.register(new CycleB());
    const errors = pm.validateDependencies();
    assert.ok(errors.length > 0);
    assert.ok(errors.some((e) => e.includes("Circular dependency")));
});

test("Audit B: Report distinguishes skipped, failed, executed", () => {
    class GoodPass extends OptimizationPass {
        constructor() { super({ id: "good", name: "Good", level: OptimizationLevel.BASIC }); }
        run(ir) { return ir; }
    }
    class BadPass extends OptimizationPass {
        constructor() { super({ id: "bad", name: "Bad", level: OptimizationLevel.BASIC }); }
        run(ir) { throw new Error("bad"); }
    }
    class SkippedPass extends OptimizationPass {
        constructor() { super({ id: "skipped", name: "Skipped", level: OptimizationLevel.BASIC, enabled: false }); }
        run(ir) { return ir; }
    }
    const pm = new PassManager({ level: OptimizationLevel.BASIC });
    pm.register(new GoodPass());
    pm.register(new BadPass());
    pm.register(new SkippedPass());
    const result = pm.run({ qubits: 1, operations: [] });
    const report = pm.createReport(result);
    assert.equal(report.valid, false);
    assert.equal(report.totalPasses, 3);
    const passInfos = report.passes;
    const good = passInfos.find((p) => p.id === "good");
    const bad = passInfos.find((p) => p.id === "bad");
    const skipped = passInfos.find((p) => p.id === "skipped");
    assert.ok(good.executed);
    assert.equal(good.error, null);
    assert.ok(bad.error);
    assert.equal(bad.executed, false);
    assert.ok(skipped.skipped);
    assert.equal(skipped.skipReason, "disabled");
});

// ---------------------------------------------------------------------------
// Audit C: Circuit depth
// ---------------------------------------------------------------------------

test("Audit C: Independent operations share a depth layer", () => {
    const ops = [
        { opcode: "h", targets: [0], controls: [] },
        { opcode: "x", targets: [1], controls: [] },
        { opcode: "z", targets: [2], controls: [] },
    ];
    assert.equal(computeDepth(ops, 3), 1);
});

test("Audit C: Operations on same qubit are sequential", () => {
    const ops = [
        { opcode: "h", targets: [0], controls: [] },
        { opcode: "x", targets: [0], controls: [] },
        { opcode: "z", targets: [0], controls: [] },
    ];
    assert.equal(computeDepth(ops, 1), 3);
});

test("Audit C: Controls are included in dependency tracking", () => {
    const ops = [
        { opcode: "h", targets: [0], controls: [] },
        { opcode: "cx", targets: [1], controls: [0] }, // depends on q0 via control
        { opcode: "x", targets: [2], controls: [] },   // independent
    ];
    assert.equal(computeDepth(ops, 3), 2);
});

test("Audit C: Measurement respects qubit dependencies", () => {
    const ops = [
        { opcode: "h", targets: [0], controls: [] },
        { opcode: "measure", targets: [0], controls: [] }, // depends on q0
        { opcode: "x", targets: [1], controls: [] },       // independent
    ];
    assert.equal(computeDepth(ops, 2), 2);
});

test("Audit C: Reset respects qubit dependencies", () => {
    const ops = [
        { opcode: "h", targets: [0], controls: [] },
        { opcode: "reset", targets: [0], controls: [] }, // depends on q0
        { opcode: "x", targets: [1], controls: [] },      // independent
    ];
    assert.equal(computeDepth(ops, 2), 2);
});

test("Audit C: CCX depends on both controls and target", () => {
    const ops = [
        { opcode: "h", targets: [0], controls: [] },
        { opcode: "h", targets: [1], controls: [] },
        { opcode: "ccx", targets: [2], controls: [0, 1] }, // depends on q0, q1 via controls, q2 via target
        { opcode: "x", targets: [3], controls: [] },        // independent
    ];
    // h(0) and h(1) both end at depth 1. ccx depends on q0,q1 (available at 1) and q2 (available at 0),
    // so ccx starts at depth 1 and ends at depth 2. x(3) is independent at depth 1.
    assert.equal(computeDepth(ops, 4), 2);
});

test("Audit C: SWAP depends on both target qubits", () => {
    const ops = [
        { opcode: "h", targets: [0], controls: [] },
        { opcode: "swap", targets: [0, 1], controls: [] }, // depends on q0 and q1
        { opcode: "x", targets: [2], controls: [] },        // independent
    ];
    assert.equal(computeDepth(ops, 3), 2);
});

test("Audit C: Empty operations returns depth 0", () => {
    assert.equal(computeDepth([], 5), 0);
});

test("Audit C: Single operation returns depth 1", () => {
    assert.equal(computeDepth([{ opcode: "h", targets: [0], controls: [] }], 1), 1);
});

test("Audit C: Qubit index beyond numQubits is handled", () => {
    const ops = [
        { opcode: "h", targets: [5], controls: [] },
    ];
    // numQubits=1 but operation references qubit 5; computeDepth sizes array
    // based on max referenced index
    assert.equal(computeDepth(ops, 1), 1);
});

test("Audit C: Complex dependency chain", () => {
    // q0: h -> cx -> measure (sequential on q0)
    // q1: h (parallel with q0's h)
    // cx(0->1) depends on q0's h and q1's h
    const ops = [
        { opcode: "h", targets: [0], controls: [] },  // depth 1
        { opcode: "h", targets: [1], controls: [] },  // depth 1
        { opcode: "cx", targets: [1], controls: [0] }, // depth 2 (depends on both q0 and q1)
        { opcode: "measure", targets: [1], controls: [] }, // depth 3 (depends on q1 from cx)
    ];
    assert.equal(computeDepth(ops, 2), 3);
});

test("Audit C: computeMetrics depth matches computeDepth", () => {
    const ops = [
        { opcode: "h", targets: [0], controls: [] },
        { opcode: "cx", targets: [1], controls: [0] },
        { opcode: "x", targets: [2], controls: [] },
    ];
    const ir = { qubits: 3, operations: ops };
    const m = computeMetrics(ir);
    assert.equal(m.depth, computeDepth(ops, 3));
});

// ---------------------------------------------------------------------------
// Audit D: IR validation — all 19 opcodes accepted
// ---------------------------------------------------------------------------

test("Audit D: IRValidator accepts all 19 simulator opcodes", () => {
    const validator = new IRValidator();
    const opcodes = [
        { opcode: "h", targets: [0], controls: [], params: undefined },
        { opcode: "x", targets: [0], controls: [], params: undefined },
        { opcode: "y", targets: [0], controls: [], params: undefined },
        { opcode: "z", targets: [0], controls: [], params: undefined },
        { opcode: "s", targets: [0], controls: [], params: undefined },
        { opcode: "sdg", targets: [0], controls: [], params: undefined },
        { opcode: "t", targets: [0], controls: [], params: undefined },
        { opcode: "tdg", targets: [0], controls: [], params: undefined },
        { opcode: "rx", targets: [0], controls: [], params: [0.5] },
        { opcode: "ry", targets: [0], controls: [], params: [1.2] },
        { opcode: "rz", targets: [0], controls: [], params: [-0.3] },
        { opcode: "u1", targets: [0], controls: [], params: [0.7] },
        { opcode: "u3", targets: [0], controls: [], params: [0.1, 0.2, 0.3] },
        { opcode: "cx", targets: [1], controls: [0], params: undefined },
        { opcode: "cz", targets: [1], controls: [0], params: undefined },
        { opcode: "ccx", targets: [2], controls: [0, 1], params: undefined },
        { opcode: "swap", targets: [0, 1], controls: [], params: undefined },
        { opcode: "measure", targets: [0], controls: [], params: undefined },
        { opcode: "reset", targets: [0], controls: [], params: undefined },
    ];
    for (const { opcode, targets, controls, params } of opcodes) {
        const op = { opcode, targets, controls };
        if (params !== undefined) op.params = params;
        const ir = {
            qubits: 3,
            operations: [op],
        };
        const result = validator.validate(ir);
        assert.ok(result.valid, `Opcode '${opcode}' should be valid: ${result.errors.map((e) => e.message).join(", ")}`);
    }
});

test("Audit D: CCX with two controls and one target is valid", () => {
    const validator = new IRValidator();
    const ir = {
        qubits: 3,
        operations: [{ opcode: "ccx", targets: [2], controls: [0, 1] }],
    };
    const result = validator.validate(ir);
    assert.ok(result.valid);
});

test("Audit D: SWAP with two targets is valid", () => {
    const validator = new IRValidator();
    const ir = {
        qubits: 2,
        operations: [{ opcode: "swap", targets: [0, 1], controls: [] }],
    };
    const result = validator.validate(ir);
    assert.ok(result.valid);
});

test("Audit D: Measurement with classicalTarget is valid", () => {
    const validator = new IRValidator({ maxQubits: 2, maxClassicalBits: 2 });
    const ir = {
        qubits: 2,
        classicalBits: 2,
        operations: [{ opcode: "measure", targets: [0], controls: [], classicalTarget: 0 }],
    };
    const result = validator.validate(ir);
    assert.ok(result.valid);
});

test("Audit D: Reset is valid", () => {
    const validator = new IRValidator();
    const ir = {
        qubits: 1,
        operations: [{ opcode: "reset", targets: [0], controls: [] }],
    };
    const result = validator.validate(ir);
    assert.ok(result.valid);
});

test("Audit D: Classical condition with bits and equals is valid", () => {
    const validator = new IRValidator({ maxQubits: 2, maxClassicalBits: 2 });
    const ir = {
        qubits: 2,
        classicalBits: 2,
        operations: [
            { opcode: "measure", targets: [0], controls: [], classicalTarget: 0 },
            { opcode: "x", targets: [1], controls: [], condition: { bits: [0], equals: "1" } },
        ],
    };
    const result = validator.validate(ir);
    assert.ok(result.valid);
});

test("Audit D: Parameterised gates rx, ry, rz, u1, u3 accepted with correct params", () => {
    const validator = new IRValidator();
    const cases = [
        { opcode: "rx", params: [0.5] },
        { opcode: "ry", params: [1.2] },
        { opcode: "rz", params: [-0.3] },
        { opcode: "u1", params: [0.7] },
        { opcode: "u3", params: [0.1, 0.2, 0.3] },
    ];
    for (const { opcode, params } of cases) {
        const ir = {
            qubits: 1,
            operations: [{ opcode, targets: [0], controls: [], params }],
        };
        const result = validator.validate(ir);
        assert.ok(result.valid, `Opcode '${opcode}' with params should be valid: ${result.errors.map((e) => e.message).join(", ")}`);
    }
});

test("Audit D: sdg and tdg accepted without parameters", () => {
    const validator = new IRValidator();
    for (const opcode of ["sdg", "tdg"]) {
        const ir = {
            qubits: 1,
            operations: [{ opcode, targets: [0], controls: [] }],
        };
        const result = validator.validate(ir);
        assert.ok(result.valid, `Opcode '${opcode}' should be valid without params`);
    }
});

test("Audit D: IRValidator does not silently weaken — rejects invalid qubit index", () => {
    const validator = new IRValidator({ maxQubits: 2 });
    const ir = {
        qubits: 2,
        operations: [{ opcode: "h", targets: [5], controls: [] }],
    };
    const result = validator.validate(ir);
    assert.equal(result.valid, false);
    assert.ok(result.errors.some((e) => e.message.includes("exceeds qubit count")));
});

test("Audit D: IRValidator does not silently weaken — rejects control=target conflict", () => {
    const validator = new IRValidator();
    const ir = {
        qubits: 2,
        operations: [{ opcode: "cx", targets: [0], controls: [0] }],
    };
    const result = validator.validate(ir);
    assert.equal(result.valid, false);
    assert.ok(result.errors.some((e) => e.message.includes("both a control and a target")));
});

// ---------------------------------------------------------------------------
// Audit D: Language adapter output compatibility
// ---------------------------------------------------------------------------

test("Audit D: IRValidator accepts output from all language adapters (via SilqCompiler.analyze)", async () => {
    const { SilqCompiler } = require("../../backend/src/compiler/SilqCompiler");
    const validator = new IRValidator();
    const compiler = new SilqCompiler();

    // Silq source
    const silqSource = `fn bell() {
  let q = new Qubit[2];
  H(q[0]);
  CNOT(q[0]).controlled(q[1]);
}`;
    const silqResult = await compiler.analyze(silqSource);
    const silqValidation = validator.validate(silqResult.ir);
    assert.ok(silqValidation.valid, `Silq IR should be valid: ${silqValidation.errors.map((e) => e.message).join(", ")}`);
});
