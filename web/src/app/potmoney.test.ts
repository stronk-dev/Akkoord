import { test } from 'node:test';
import assert from 'node:assert/strict';
import { euro, parseEuro, balanceText } from './potmoney.ts';

test('euro formats cents the Dutch way', () => {
  assert.equal(euro(0), '€ 0,00');
  assert.equal(euro(123450), '€ 1.234,50');
  assert.equal(euro(-6080), '−€ 60,80');
  assert.equal(euro(100000000), '€ 1.000.000,00');
});

test('parseEuro reads what people type', () => {
  for (const [s, c] of [['12,50', 1250], ['12.50', 1250], ['€ 1.234,5', 123450], ['1234', 123400], ['1.234', 123400], ['0,21', 21], ['300', 30000], [' 7,05 ', 705]] as const)
    assert.equal(parseEuro(s), c, s);
  for (const s of ['', 'abc', '1,234,5', '12,345', '-5', '1.2.3']) assert.equal(parseEuro(s), null, s);
});

test('balanceText says who gets what', () => {
  assert.equal(balanceText(0), 'quitte');
  assert.equal(balanceText(10080), 'krijgt nog € 100,80');
  assert.equal(balanceText(-22240), 'moet nog € 222,40 afdragen');
});
