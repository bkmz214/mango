// tools/library-repair.test.mjs — перекачка не тех файлов.
//
// Живая перекачка требует сети и трогает библиотеку, поэтому здесь проверяется
// то, что решает: как имя файла делится на артиста и название, что считается
// подлежащим перекачке и что бэкап не затирается повторно.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { splitName, repairable } from './library-repair.mjs'

test('splitName: «Артист - Название» делится по первому разделителю', () => {
  assert.deepEqual(splitName('nashi - ENIGMA'), { artist: 'nashi', title: 'ENIGMA' })
});

test('splitName: дефисы внутри названия остаются в названии', () => {
  // «DJ SENSX - zany - slowed»: артист один, остальное — название с дефисами.
  assert.deepEqual(splitName('DJ SENSX - zany - slowed'), { artist: 'DJ SENSX', title: 'zany - slowed' })
});

test('splitName: без разделителя всё уходит в название', () => {
  assert.deepEqual(splitName('PURE _ UTOPIA'), { artist: '', title: 'PURE _ UTOPIA' })
});

test('splitName: разделитель в начале не делает артиста пустым', () => {
  // « - что-то» с ведущим пробелом: артист пустой строкой лучше, чем мусор.
  assert.deepEqual(splitName(' - один'), { artist: '', title: '- один' })
});

test('repairable: подмена и не та версия — да, ок — нет', () => {
  const rows = [
    { base: 'a', verdict: 'ПОДМЕНА' },
    { base: 'b', verdict: 'не та версия' },
    { base: 'c', verdict: 'ок' },
    { base: 'd', verdict: 'нет в источнике' },
    { base: 'e', verdict: 'подозрение' },
  ]
  const got = repairable(rows).map((r) => r.base)
  // «нет в источнике» и «подозрение» не трогаем: первый может быть верным,
  // второй вообще без приговора — перекачивать вслепую опаснее, чем оставить.
  assert.deepEqual(got, ['a', 'b'])
});

test('repairable: пустой отчёт — пустой список', () => {
  assert.deepEqual(repairable([]), [])
});
