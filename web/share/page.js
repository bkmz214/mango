import { decodeTrackLink, encodeTrackLink } from '../src/mango/trackLink.ts'

const get = selector => document.querySelector(selector)
const track = decodeTrackLink(location.href, location.origin)
if (track) {
  get('h1').textContent = track.title
  get('#artist').textContent = track.artist
  if (track.cover) {
    const image = get('img')
    image.onload = () => { image.hidden = false }
    image.src = track.cover
  }
  get('#open').href = encodeTrackLink(track)
  get('#actions').hidden = false
  get('button').onclick = async () => {
    try {
      await navigator.clipboard.writeText(location.href)
      get('output').textContent = 'Ссылка скопирована'
    } catch {
      const input = get('input')
      input.value = location.href
      input.hidden = false
      input.select()
      get('output').textContent = 'Скопируйте выделенную ссылку вручную.'
    }
  }
}
window.addEventListener('hashchange', () => location.reload())
