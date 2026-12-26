import test from 'node:test';
import assert from 'node:assert/strict';
import { isArchiveColumnUnavailable } from '../src/lib/advertisementArchive.js';

test('la compatibilidad solo oculta la ausencia de la columna de retiro', () => {
  assert.equal(isArchiveColumnUnavailable({code:'42703',message:'column advertisements.archived_at does not exist'}),true);
  assert.equal(isArchiveColumnUnavailable({code:'42703',message:'column advertisements.status does not exist'}),false);
  assert.equal(isArchiveColumnUnavailable({code:'42501',message:'permission denied archived_at'}),false);
  assert.equal(isArchiveColumnUnavailable(null),false);
});
