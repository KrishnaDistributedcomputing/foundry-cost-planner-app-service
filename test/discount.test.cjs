'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { estimate } = require('../dist/hybrid-engine.js');

function plan(overrides = {}) {
  return {
    mode: 'cloud', modelCurrency: 'USD', modelPublished: true,
    baseModel: { ok: true, monthlyCalls: 100, monthlyTasks: 100, inputTotal: 3200, outputTotal: 1000, modelCost: 100 },
    serviceLines: [], hardware: { enabled: false }, reservePercent: 20, horizonMonths: 24,
    ...overrides,
  };
}

function service(id, rate, overrides = {}) {
  return {
    id, enabled: true, domain: 'cloud', recurrence: 'monthly', pricingStatus: 'verified',
    quantity: 1, unitSize: 1, freeQuantity: 0, rate, ...overrides,
  };
}

test('omitted, cleared and zero discounts preserve the original estimate', () => {
  for (const fields of [{}, { discountPct: '' }, { discountPct: 0 }, { discountPct: '0.00' }]) {
    const result = estimate(plan(fields));
    assert.equal(result.complete, true);
    assert.equal(result.discountAmount, 0);
    assert.equal(result.monthlyCashRunRate, 100);
    assert.equal(result.monthlyPlanningBudget, 120);
  }
});

test('apply the discount to routed tokens and eligible service charges before reserves', () => {
  const result = estimate(plan({
    mode: 'hybrid', cloudShare: 50, discountPct: '35',
    serviceLines: [
      // 10 free units, then 10 at $3 and 10 at $2.
      service('tiered', null, { quantity: 30, freeQuantity: 10,
        tiers: [{ minimumUsageQuantity: 0, rate: 3 }, { minimumUsageQuantity: 10, rate: 2 }] }),
      service('custom', 10, { pricingStatus: 'custom' }),
      service('local', 20, { domain: 'local' }),
      service('shared', 5, { domain: 'shared' }),
      service('setup', 200, { recurrence: 'oneTime' }),
      service('disabled', 50, { enabled: false }),
    ],
  }));
  assert.equal(result.complete, true);
  assert.equal(result.cloudModelCost, 50);
  assert.equal(result.lines[0].cost, 50);
  assert.equal(result.discountBase, 100);
  assert.equal(result.discountAmount, 35);
  assert.equal(result.cloudSubtotal, 75);
  assert.equal(result.monthlyCashRunRate, 100);
  assert.equal(result.monthlyReserve, 20);
  assert.equal(result.perTask, 1);
  assert.equal(result.totalUpfront, 200);
  assert.equal(result.year1CashBudget, 1640);
  assert.equal(result.horizonCashBudget, 3080);
});

test('a full discount preserves custom model prices and manual assumptions', () => {
  const result = estimate(plan({
    discountPct: 100, modelPublished: false,
    serviceLines: [service('storage', 15), service('estimate', 8, { pricingStatus: 'assumption' })],
  }));
  assert.equal(result.discountAmount, 15);
  assert.equal(result.monthlyCashRunRate, 108);
  assert.equal(estimate(plan({ discountPct: '100.00' })).monthlyCashRunRate, 0);
});

test('local-only plans have no eligible Azure costs', () => {
  const result = estimate(plan({
    mode: 'local', discountPct: 35,
    serviceLines: [service('storage', 15), service('power', 8, { domain: 'local' })],
  }));
  assert.equal(result.discountBase, 0);
  assert.equal(result.discountAmount, 0);
  assert.equal(result.monthlyCashRunRate, 8);
});

test('a missing rate still prevents a final budget after a partial discount', () => {
  const result = estimate(plan({ discountPct: '12.25', serviceLines: [service('unknown', null)] }));
  assert.equal(result.ok, true);
  assert.equal(result.complete, false);
  assert.equal(result.knownMonthlySubtotal, 87.75);
  assert.equal(result.cloudSubtotal, null);
  assert.equal(result.monthlyPlanningBudget, null);
  assert.equal(result.year1CashBudget, null);
});

test('invalid percentages cannot produce a budget', () => {
  for (const discountPct of [-1, 100.01, '1.234', '35%', 'NaN', Infinity, true]) {
    const result = estimate(plan({ discountPct }));
    assert.equal(result.ok, false, String(discountPct));
    assert.ok(result.errors.discountPct);
    assert.equal(result.monthlyPlanningBudget, null);
  }
});

const calculator = require('../dist/calculator.js');

test('model discount is taken after caching, before allowance, without discounting other charges', () => {
  const inputs = {...calculator.defaults, cacheShare: 20, otherCharges: 10};
  const full = calculator.estimate(inputs);
  const net = calculator.estimate({...inputs, discountPct: '12.25'});
  assert.equal(net.modelList, full.modelCost);
  assert.equal(net.discountAmount, full.modelCost * 0.1225);
  assert.equal(net.baseCost, net.modelCost + 10);
  assert.ok(Math.abs(net.allowanceCost - net.baseCost * 0.2) < 1e-10);
  assert.equal(net.perTask, net.modelCost / full.monthlyTasks);
  assert.equal(net.annualBudget, net.budget * 12);
});

test('custom model rates are protected and comparisons use the published model rate', () => {
  const inputs = {...calculator.defaults, discountPct: 35, customRate: true};
  assert.equal(calculator.estimate(inputs).modelCost, 33);
  const net = calculator.estimateForModel(inputs, calculator.defaults);
  assert.equal(net.modelCost.toFixed(2), '21.45');
  assert.equal(net.budget.toFixed(2), '25.74');
  assert.equal(calculator.estimate({...inputs, discountPct: '100.01'}).ok, false);
  assert.equal(calculator.estimate({...inputs, discountPct: ''}).discountAmount, 0);
});

test('region defaults use supported FX currencies with a USD fallback', () => {
  const fx = require('../dist/fx-snapshot.json');
  for (const [id, code] of Object.entries({
    eastus2: 'USD', canadaeast: 'CAD', canadacentral: 'CAD', uksouth: 'GBP', westeurope: 'EUR',
    centralindia: 'INR', japaneast: 'JPY', australiaeast: 'AUD', southeastasia: 'SGD',
    switzerlandnorth: 'CHF', newzealandnorth: 'NZD', other: 'USD',
  })) assert.equal(calculator.currencyForRegion(id), code);
  for (const [code, names] of Object.entries(calculator.regions)) {
    assert.ok(fx.ratesPerUSD[code] > 0);
    for (const name of names) assert.equal(calculator.currencyForRegion(calculator.regionId(name)), code);
  }
});
