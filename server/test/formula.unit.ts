import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { checkFormula, formulaRefs, parseFormula, runFormula } from '../src/formula.js';

const run = (src: string, values: Record<string, string | number | boolean | null> = {}) => runFormula(src, values, new Date('2026-12-07T00:00:00Z'));
const value = (src: string, values?: Record<string, string | number | boolean | null>) => {
  const r = run(src, values);
  assert.ok('value' in r, `expected a value for ${src}, got ${JSON.stringify(r)}`);
  return r.value;
};

describe('formula language', () => {
  it('works out the EMI from the Setup design', () => {
    const emi = value('ROUND(Amount * (Rate / 1200) / (1 - (1 + Rate / 1200) ^ -Tenure), 0)', { Amount: 4500000, Rate: 8.6, Tenure: 240 });
    assert.equal(emi, 39337);
  });

  it('follows precedence: power before minus, * before +, & last among maths', () => {
    assert.equal(value('-2 ^ 2'), -4);
    assert.equal(value('2 ^ -1'), 0.5);
    assert.equal(value('1 + 2 * 3'), 7);
    assert.equal(value('"a" & 1 + 2'), 'a3');
    assert.equal(value('2 ^ 3 ^ 2'), 512);
  });

  it('matches names whatever their case, spaces or underscores', () => {
    assert.equal(value('collateral_value / 2', { CollateralValue: 10 }), 5);
    assert.equal(value('LOAN_AMOUNT', { 'Loan amount': 3 }), 3);
  });

  it('gives blank for blank inputs and division by zero', () => {
    assert.equal(value('Amount * 2', { Amount: null }), null);
    assert.equal(value('1 / 0'), null);
    assert.equal(value('BLANKVALUE(Amount, 7)', { Amount: null }), 7);
    assert.equal(value('ISBLANK(Amount)', { Amount: '' }), true);
  });

  it('compares text without case and numbers as numbers', () => {
    assert.equal(value('Stage = "sanctioned"', { Stage: 'Sanctioned' }), true);
    assert.equal(value('"10" > 9'), true);
    assert.equal(value('IF(AND(Stage = "Sanctioned", LTV > 80), "Too high", "OK")', { Stage: 'Sanctioned', LTV: 84 }), 'Too high');
    assert.equal(value('NOT(OR(1 > 2, FALSE))'), true);
    assert.equal(value('1 <> 2'), true);
  });

  it('has text and date functions', () => {
    assert.equal(value('UPPER(LEFT)', { LEFT: 'ab' }), 'AB');
    assert.equal(value('LEN("hello")'), 5);
    assert.equal(value('CONTAINS("Home loan", "LOAN")'), true);
    assert.equal(value('DAYS("2026-12-10", TODAY())'), 3);
    assert.equal(value('YEAR("2026-03-04") * 100 + MONTH("2026-03-04")'), 202603);
    assert.equal(value('MAX(1, Amount, 3)', { Amount: null }), 3);
  });

  it('reports problems with their position', () => {
    assert.deepEqual(run('1 +'), { error: 'The formula ends too early', pos: 3 });
    assert.equal((run('ROUND(1, 2, 3)') as { error: string }).error, 'ROUND takes 1 to 2 values');
    assert.equal((run('FOO(1)') as { error: string }).error, 'There is no function called FOO');
    assert.equal((run('(1 + 2') as { error: string }).error, 'A bracket is not closed');
    assert.equal((run('"open') as { error: string }).error, 'Text is missing its closing "');
    assert.equal((run('Amout * 2', { Amount: 1 }) as { error: string }).error, 'There is no field called Amout');
    assert.deepEqual(checkFormula('Amount + Amout', ['Amount']), { message: 'There is no field called Amout', pos: 9 });
    assert.equal(checkFormula('Amount * 2', ['amount']), null);
  });

  it('lists the fields a formula reads and refuses formulas that are too deep or too long', () => {
    assert.deepEqual([...formulaRefs(parseFormula('IF(A > B, C, A)'))].sort(), ['A', 'B', 'C']);
    assert.throws(() => parseFormula('('.repeat(80) + '1' + ')'.repeat(80)), /nested too deeply/);
    assert.throws(() => parseFormula('1+'.repeat(1100) + '1'), /at most 2000/);
  });

  it('cannot reach anything outside the values it is given', () => {
    assert.equal((run('constructor') as { error: string }).error, 'There is no field called constructor');
    assert.equal((run('__proto__', {}) as { error: string }).error, 'There is no field called __proto__');
  });
});
