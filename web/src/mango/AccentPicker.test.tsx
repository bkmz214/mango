import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import AccentPicker from './AccentPicker'

function Picker() {
  const [value, setValue] = useState('#ff0000')
  return <><AccentPicker value={value} onChange={setValue} /><output>{value}</output></>
}

it('принимает HEX с # и без, не применяет некорректный цвет', () => {
  render(<Picker />)
  const input = screen.getByRole('textbox', { name: /HEX/ }) as HTMLInputElement
  for (const code of ['#123ABC', '00AAbb']) {
    fireEvent.change(input, { target: { value: code } })
    expect(screen.getByRole('status').textContent).toBe('#' + code.slice(-6).toLowerCase())
  }
  fireEvent.change(input, { target: { value: '#123ZZZ' } })
  expect(screen.getByRole('status').textContent).toBe('#00aabb')
  fireEvent.blur(input)
  expect(input.value).toBe('#00aabb')
})

it('сохраняет оттенок при нулевой яркости и восстанавливает цвет', () => {
  render(<Picker />)
  const slider = screen.getByRole('slider', { name: 'Яркость' })
  fireEvent.change(slider, { target: { value: '0' } })
  expect(screen.getByRole('status').textContent).toBe('#000000')
  fireEvent.change(slider, { target: { value: '50' } })
  expect(screen.getByRole('status').textContent).toBe('#800000')
})

it('перемещает маркер от белого центра до голубого края и поддерживает стрелки', () => {
  render(<Picker />)
  const wheel = screen.getByLabelText('Цветовой круг')
  vi.spyOn(wheel, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 100))
  fireEvent.pointerDown(wheel, { pointerId: 1, button: 0, clientX: 50, clientY: 50 })
  expect(screen.getByRole('status').textContent).toBe('#ffffff')
  fireEvent.pointerMove(wheel, { pointerId: 1, buttons: 1, clientX: 50, clientY: 110 })
  expect(screen.getByRole('status').textContent).toBe('#00ffff')
  fireEvent.keyDown(wheel, { key: 'ArrowRight' })
  expect(screen.getByRole('status').textContent).not.toBe('#00ffff')
})
