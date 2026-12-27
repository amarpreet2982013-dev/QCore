"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PhaseFlipChannel = void 0;
const NoiseModel_1 = require("./NoiseModel");

/**
 * Phase-flip channel.
 *
 * Applies a phase-flip (Pauli Z) error with probability p:
 *
 *   ρ' = (1-p) ρ + p Z ρ Z
 *
 * Kraus operators:
 *   E₀ = √(1-p) I = [[√(1-p), 0], [0, √(1-p)]]
 *   E₁ = √p     Z = [[√p, 0], [0, -√p]]
 *
 * Parameters:
 *   p - Flip probability, must be in [0, 1].
 *     p = 0: No error (identity channel).
 *     p = 1: Phase always flipped (Z ρ Z).
 *     p = 0.5: Maximally noisy phase-flip channel.
 *
 * @example
 * const noise = new PhaseFlipChannel({ p: 0.01 });
 * const result = noise.apply(rhoReal, rhoImag, numQubits, [0]);
 */
class PhaseFlipChannel extends NoiseModel_1.NoiseModel {
    constructor(params = {}) {
        super(params);
        this.p = params.p ?? 0;
    }
    validateParams(params) {
        const p = params.p ?? 0;
        if (typeof p !== "number" || !isFinite(p) || p < 0 || p > 1) {
            throw new Error(`PhaseFlipChannel: parameter 'p' must be a number in [0, 1], got ${p}.`);
        }
    }
    getId() {
        return "phase-flip";
    }
    getDescription() {
        return `Phase-flip channel (p = ${this.p})`;
    }
    getKrausOperators(qubit) {
        const p = this.p;
        const sqrt1mp = Math.sqrt(1 - p);
        const sqrtp = Math.sqrt(p);
        // E₀ = √(1-p) I
        const e0 = [sqrt1mp, 0, 0, 0, 0, 0, sqrt1mp, 0];
        // E₁ = √p Z = [[√p, 0], [0, -√p]]
        const e1 = [sqrtp, 0, 0, 0, 0, 0, -sqrtp, 0];
        return [e0, e1];
    }
}
exports.PhaseFlipChannel = PhaseFlipChannel;
