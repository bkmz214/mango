import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { CoverDeck } from './PremiereShell'

afterEach(cleanup)

it('рисует реальные обложки и добивает недостающие слоты процедурными', () => {
  const { container } = render(
    <CoverDeck covers={['https://img/one.jpg', 'https://img/two.jpg']} limit={4} layout="hero" />,
  )
  const images = Array.from(container.querySelectorAll('img'))
  expect(images.map((img) => img.getAttribute('src'))).toEqual(['https://img/one.jpg', 'https://img/two.jpg'])
  expect(container.querySelectorAll('.pr-proc')).toHaveLength(2)
  expect(container.querySelectorAll('.pr-cover')).toHaveLength(4)
})

it('заменяет битую обложку процедурным фоном без иконки ошибки', () => {
  const { container } = render(
    <CoverDeck covers={['https://img/broken.jpg']} limit={1} layout="finale" />,
  )
  const img = container.querySelector('img')!
  expect(img).not.toBeNull()
  fireEvent.error(img)
  expect(container.querySelector('img')).toBeNull()
  expect(container.querySelectorAll('.pr-proc')).toHaveLength(1)
})
