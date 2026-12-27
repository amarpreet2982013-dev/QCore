"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SilqCompiler = void 0;
const CircuitGenerator_1 = require("./CircuitGenerator");
const IRGenerator_1 = require("./IRGenerator");
const Lexer_1 = require("./Lexer");
const OpenQasmGenerator_1 = require("./OpenQasmGenerator");
const Parser_1 = require("./Parser");
const SemanticAnalyzer_1 = require("./SemanticAnalyzer");
const PassManager_1 = require("./PassManager");
const CircuitMetrics_1 = require("./CircuitMetrics");
const IRValidator_1 = require("./IRValidator");
class SilqCompiler {
    lexer;
    parser;
    analyzer;
    irGenerator;
    qasmGenerator;
    circuitGenerator;
    passManager;
    constructor(lexer = new Lexer_1.Lexer(), parser = new Parser_1.Parser(), analyzer = new SemanticAnalyzer_1.SemanticAnalyzer(), irGenerator = new IRGenerator_1.IRGenerator(), qasmGenerator = new OpenQasmGenerator_1.OpenQasmGenerator(), circuitGenerator = new CircuitGenerator_1.CircuitGenerator(), passManager = new PassManager_1.PassManager()) {
        this.lexer = lexer;
        this.parser = parser;
        this.analyzer = analyzer;
        this.irGenerator = irGenerator;
        this.qasmGenerator = qasmGenerator;
        this.circuitGenerator = circuitGenerator;
        this.passManager = passManager;
    }
    async analyze(source) { const tokens = this.lexer.tokenize(source); const parsed = this.parser.parse(tokens); const semantic = this.analyzer.analyze(parsed.ast); const generated = this.irGenerator.generate(parsed.ast, semantic); const diagnostics = [...parsed.diagnostics, ...semantic.diagnostics, ...generated.diagnostics]; return { tokens, ast: parsed.ast, semantic, ir: generated.ir, qasm: this.qasmGenerator.generate(generated.ir), circuit: this.circuitGenerator.generate(generated.ir), diagnostics }; }
    async parse(source) { return (await this.analyze(source)).ast; }
    async compile(source) { return new TextEncoder().encode((await this.analyze(source)).qasm); }
    async diagnostics(source) { return (await this.analyze(source)).diagnostics; }
    async generateCircuit(source) { return (await this.analyze(source)).circuit; }
    /**
     * Run optimisation passes on a QuantumIR.
     *
     * By default the optimisation level is NONE, which executes zero passes
     * and returns the IR unchanged. Callers can opt into optimisation by
     * passing a level (BASIC, STANDARD, AGGRESSIVE) and/or by registering
     * custom passes on the compiler's passManager.
     *
     * This method does not modify the behaviour of analyze(), parse(),
     * compile(), diagnostics(), or generateCircuit(). Those methods continue
     * to run zero optimisation passes.
     *
     * @param {Object} ir - QuantumIR to optimise.
     * @param {Object} [options]
     * @param {number} [options.level] - Optimization level (default: NONE from passManager).
     * @param {Object} [options.context] - Optional context passed to passes.
     * @param {boolean} [options.validateIR=true] - Whether to validate IR structure before and after.
     * @returns {Promise<{ optimizedIR, result }>} The optimized IR and the full optimization result.
     */
    async optimize(ir, options = {}) {
        const result = this.passManager.run(ir, {
            level: options.level,
            context: options.context,
            validateIR: options.validateIR,
        });
        return {
            optimizedIR: result.optimizedIR,
            result,
        };
    }
}
exports.SilqCompiler = SilqCompiler;

