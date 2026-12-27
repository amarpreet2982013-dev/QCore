"use strict";

const {
    StateVectorSimulator,
    SUPPORTED_STATE_VECTOR_OPCODES,
    MAX_SUPPORTED_QUBITS,
    DEFAULT_MEMORY_BUDGET_MB,
    BYTES_PER_AMPLITUDE,
} = require("./StateVectorSimulator");
const {
    DensityMatrixSimulator,
    MAX_DENSITY_MATRIX_QUBITS,
    DEFAULT_DENSITY_MATRIX_MEMORY_BUDGET_MB,
    SUPPORTED_DENSITY_MATRIX_OPCODES,
} = require("./DensityMatrixSimulator");
const { StabilizerSimulator } = require("./StabilizerSimulator");
const { SparseStateVectorSimulator } = require("./SparseStateVectorSimulator");

const {
    EngineRegistry,
    EngineMetadata,
    EngineRegistrationError,
    EngineNotFoundError,
    defaultEngineRegistry,
} = require("./EngineRegistry");

const { NoiseModel } = require("./noise/NoiseModel");
const { BitFlipChannel } = require("./noise/BitFlipChannel");
const { PhaseFlipChannel } = require("./noise/PhaseFlipChannel");
const { DepolarizingChannel } = require("./noise/DepolarizingChannel");
const { AmplitudeDampingChannel } = require("./noise/AmplitudeDampingChannel");
const { TrajectoryNoiseAdapter } = require("./noise/TrajectoryNoiseAdapter");

const { QuantumDebugger } = require("./QuantumDebugger");
const { DebuggerService } = require("./DebuggerService");

const { SilqCompiler } = require("./backend/src/compiler/SilqCompiler");
const { CircuitGenerator, circuitModelToIR } = require("./backend/src/compiler/CircuitGenerator");
const { IRValidator, ValidationResult } = require("./backend/src/compiler/IRValidator");
const { OptimizationPass, OptimizationLevel } = require("./backend/src/compiler/OptimizationPass");
const { PassManager, PassManagerError } = require("./backend/src/compiler/PassManager");
const { CircuitMetrics, computeDepth, computeMetrics } = require("./backend/src/compiler/CircuitMetrics");
const { Lexer } = require("./backend/src/compiler/Lexer");
const { Parser } = require("./backend/src/compiler/Parser");
const { SemanticAnalyzer } = require("./backend/src/compiler/SemanticAnalyzer");
const { IRGenerator } = require("./backend/src/compiler/IRGenerator");
const { OpenQasmGenerator } = require("./backend/src/compiler/OpenQasmGenerator");

const languageRegistry = require("./backend/src/languages");
const { evaluateAngleTokens } = require("./backend/src/languages/AngleExpression");

const simulators = Object.freeze({
    StateVectorSimulator,
    DensityMatrixSimulator,
    StabilizerSimulator,
    SparseStateVectorSimulator,
});

const registry = Object.freeze({
    EngineRegistry,
    EngineMetadata,
    EngineRegistrationError,
    EngineNotFoundError,
    defaultEngineRegistry,
});

const noise = Object.freeze({
    NoiseModel,
    BitFlipChannel,
    PhaseFlipChannel,
    DepolarizingChannel,
    AmplitudeDampingChannel,
    TrajectoryNoiseAdapter,
});

const debugging = Object.freeze({
    QuantumDebugger,
    DebuggerService,
});

const compiler = Object.freeze({
    SilqCompiler,
    CircuitGenerator,
    circuitModelToIR,
    IRValidator,
    ValidationResult,
    OptimizationPass,
    OptimizationLevel,
    PassManager,
    PassManagerError,
    CircuitMetrics,
    computeDepth,
    computeMetrics,
    Lexer,
    Parser,
    SemanticAnalyzer,
    IRGenerator,
    OpenQasmGenerator,
});

const languages = Object.freeze({
    defaultLanguageRegistry: languageRegistry.defaultLanguageRegistry,
    createDefaultLanguageRegistry: languageRegistry.createDefaultLanguageRegistry,
    LanguageRegistry: languageRegistry.LanguageRegistry,
    SilqLanguageAdapter: languageRegistry.SilqLanguageAdapter,
    OpenQasm2LanguageAdapter: languageRegistry.OpenQasm2LanguageAdapter,
    OpenQasm2Parser: languageRegistry.OpenQasm2Parser,
    OpenQasm3LanguageAdapter: languageRegistry.OpenQasm3LanguageAdapter,
    OpenQasm3Parser: languageRegistry.OpenQasm3Parser,
    QSharpLanguageAdapter: languageRegistry.QSharpLanguageAdapter,
    QSharpParser: languageRegistry.QSharpParser,
    QuilLanguageAdapter: languageRegistry.QuilLanguageAdapter,
    QuilParser: languageRegistry.QuilParser,
});

const utilities = Object.freeze({
    SUPPORTED_STATE_VECTOR_OPCODES,
    MAX_SUPPORTED_QUBITS,
    DEFAULT_MEMORY_BUDGET_MB,
    BYTES_PER_AMPLITUDE,
    MAX_DENSITY_MATRIX_QUBITS,
    DEFAULT_DENSITY_MATRIX_MEMORY_BUDGET_MB,
    SUPPORTED_DENSITY_MATRIX_OPCODES,
    evaluateAngleTokens,
});

const api = Object.freeze({
    ...simulators,
    ...registry,
    ...noise,
    ...debugging,
    ...compiler,
    ...languages,
    ...utilities,
    simulators,
    registry,
    noise,
    debugging,
    compiler,
    languages,
    utilities,
});

module.exports = new Proxy(api, {
    get(target, property, receiver) {
        if (typeof property === "symbol" || Object.prototype.hasOwnProperty.call(target, property)) {
            return Reflect.get(target, property, receiver);
        }
        throw new Error(`Unsupported QCore export: '${String(property)}'.`);
    },
});
