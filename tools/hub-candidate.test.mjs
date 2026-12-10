// Порог уверенности в кандидате: чужой трек не должен попасть в библиотеку.
//
// Замер 2026-12-10, из-за которого это появилось: из 48 файлов библиотеки 10
// оказались чужими треками с верным названием в имени файла. Например
// «nashi - ENIGMA» весил 306 с против 102.6 с у источника, а
// «SXLSH - NBA x MYLANCORE» — 164.6 с против 130.9 с.
//
// Старый pickVideo возвращал cands[0] без проверки: если все шесть кандидатов
// чужие, в библиотеку ложился «наименее далёкий из плохих».
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { candidateConfident } from './hub.mjs'

const C = (title, duration) => ({ id: 'x', title, duration })

test('кандидат с верным названием и артистом проходит', () => {
  assert.equal(candidateConfident(C('SXLSH - panamera x hoodtrap', 149), 'panamera x hoodtrap', ['SXLSH'], 149), true)
})

test('чужое название — отказ, даже если длительность совпала', () => {
  // Ровно тот случай, что владелец услышал: в плеере «panamera», в колонках
  // другая музыка. Имя совпадало, содержимое — нет.
  assert.equal(candidateConfident(C('Oliver Tree - Life Goes On', 149), 'panamera x hoodtrap', ['SXLSH'], 149), false)
})

test('длительность втрое больше — отказ (реальный файл nashi — ENIGMA)', () => {
  assert.equal(candidateConfident(C('nashi - ENIGMA (full album mix)', 306), 'ENIGMA', ['nashi'], 102.6), false)
})

test('длительность заметно мимо и название частичное — отказ (NBA x MYLANCORE)', () => {
  assert.equal(candidateConfident(C('NBA', 164.6), 'NBA x MYLANCORE', ['SXLSH'], 130.9), false)
})

test('частичное название, но верный артист — пропускаем: slowed бывает переставлен', () => {
  assert.equal(candidateConfident(C('foreveryaho - Max Dont Have Sex With Your Ex Slowed', 154.6), 'Max Don\'t Have Sex With Your Ex - Slowed', ['foreveryaho'], 154.6), true)
})

test('пустой кандидат не проходит', () => {
  assert.equal(candidateConfident(null, 'title', ['artist'], 100), false)
})

test('название из одного слова совпало — пропускаем', () => {
  assert.equal(candidateConfident(C('TRUST ME', 95), 'Trust Me', [], 95), true)
})
