"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DepolarizingChannel = void 0;
const NoiseModel_1 = require("./NoiseModel");

/**
 * Depolarizing channel (1-qubit).
 *
 * Applies a random Pauli error (X, Y, or Z) with total probability p:
 *
 *   ρ' = (1-p) ρ + (p/3) (X ρ X + Y ρ Y + Z ρ Z)
 *
 * Kraus operators:
 *   E₀ = √(1-p) I
 *   E₁ = √(p/3) X
 *   E₂ = √(p/3) Y
 *   E₃ = √(p/3) Z
 *
 * Parameters:
 *   p - Depolarizing probability, must be in [0, 1].
 *     p = 0: No error (identity channel).
 *     p = 0.75: Complete depolarization to I/2 (ρ → I/2).
 *     p = 1: The documented Pauli-channel output:
 *            ρ' = (2/3)I - (1/3)ρ.
 *
 * @example
 * const noise = new DepolarizingChannel({ p: 0.01 });
 * const result = noise.apply(rhoReal, rhoImag, numQubits, [0]);
 */
class DepolarizingChannel extends NoiseModel_1.NoiseModel {
    constructor(params = {}) {
        super(params);
        this.p = params.p ?? 0;
    }
    validateParams(params) {
        const p = params.p ?? 0;
        if (typeof p !== "number" || !isFinite(p) || p < 0 || p > 1) {
            throw new Error(`DepolarizingChannel: parameter 'p' must be a number in [0, 1], got ${p}.`);
        }
    }
    getId() {
        return "depolarizing";
    }
    getDescription() {
        return `Depolarizing channel (p = ${this.p})`;
    }
    getKrausOperators(qubit) {
        const p = this.p;
        const sqrt1mp = Math.sqrt(1 - p);
        const sqrtp3 = Math.sqrt(p / 3);
        // E₀ = √(1-p) I
        const e0 = [sqrt1mp, 0, 0, 0, 0, 0, sqrt1mp, 0];
        // E₁ = √(p/3) X = [[0, √(p/3)], [√(p/3), 0]]
        const e1 = [0, 0, sqrtp3, 0, sqrtp3, 0, 0, 0];
        // E₂ = √(p/3) Y = [[0, -i√(p/3)], [i√(p/3), 0]]
        const e2 = [0, 0, 0, -sqrtp3, 0, sqrtp3, 0, 0];
        // E₃ = √(p/3) Z = [[√(p/3), 0], [0, -√(p/3)]]
        const e3 = [sqrtp3, 0, 0, 0, 0, 0, -sqrtp3, 0];
        return [e0, e1, e2, e3];
    }
}
exports.DepolarizingChannel = DepolarizingChannel;
