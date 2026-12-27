import { afterEach, describe, it, expect, vi } from 'vitest'
import {
  HUB_BASE,
  hubAudioUrl,
  hubListen,
  hubPlayUrl,
  hubScStreamUrl,
  hubWarm,
  hubImg,
  featureKey,
  aiKeyOf,
  unplayableKeyOf,
  aiBaseKeyFromKey,
  normWords,
  simTitle,
  rankByTitle,
} from './api'

/**
 * Чистые функции api.ts — то, что не трогает DOM и сеть.
 *
 * Первый класс проверок — сборка URL. Это ровно тот баг, который чинили в
 * бэкенде (кириллица в cp1251 не доезжала до node): если в URL не стоит
 * encodeURIComponent, русское название превращается в мусор, а `&` в названии
 * трека разрезает запрос на лишний параметр. Проверяем не строку целиком, а
 * разбор обратно через URLSearchParams: он ловит именно потерю данных.
 */

/** Значение параметра так, как его увидит хаб после декодирования. */
function param(url: string, name: string): string | null {
  return new URL(url).searchParams.get(name)
}

describe('hubAudioUrl', () => {
  it('собирает адрес от HUB_BASE и кладёт artist/title/q', () => {
    const u = hubAudioUrl('Thomas Mraz', 'Rolling Stoner')
    expect(u.startsWith(HUB_BASE + '/yt-audio?')).toBe(true)
    expect(param(u, 'artist')).toBe('Thomas Mraz')
    expect(param(u, 'title')).toBe('Rolling Stoner')
    expect(param(u, 'q')).toBe('high')
  })

  it('по умолчанию качество high, явно — eco', () => {
    expect(param(hubAudioUrl('A', 'B'), 'q')).toBe('high')
    expect(param(hubAudioUrl('A', 'B', 'eco'), 'q')).toBe('eco')
  })

  it('кириллица в artist и title доезжает без потерь', () => {
    // Тот самый случай: «Когда ты улыбаешься» из библиотеки владельца.
    const u = hubAudioUrl('Исполнитель', 'Когда ты улыбаешься')
    expect(param(u, 'artist')).toBe('Исполнитель')
    expect(param(u, 'title')).toBe('Когда ты улыбаешься')
    // Сырых русских букв в URL быть не должно — их надо кодировать.
    expect(u).not.toMatch(/[а-яё]/i)
  })

  it('& в названии не разрезает запрос на лишний параметр', () => {
    // Без encodeURIComponent получилось бы title=A и отдельный параметр B.
    const u = hubAudioUrl('A & B', 'C & D')
    expect(param(u, 'artist')).toBe('A & B')
    expect(param(u, 'title')).toBe('C & D')
    expect(param(u, 'q')).toBe('high')
    expect([...new URL(u).searchParams.keys()]).toEqual(['artist', 'title', 'q'])
  })

  it('кодирует + и # — иначе + станет пробелом, а # обрежет запрос', () => {
    const u = hubAudioUrl('C++', 'Track #1')
    expect(param(u, 'artist')).toBe('C++')
    expect(param(u, 'title')).toBe('Track #1')
    expect(u).not.toContain('#')
  })

  it('пустые строки не ломают адрес', () => {
    const u = hubAudioUrl('', '')
    expect(param(u, 'artist')).toBe('')
    expect(param(u, 'title')).toBe('')
    expect(param(u, 'q')).toBe('high')
  })
})

describe('hubPlayUrl / hubScStreamUrl / hubImg', () => {
  it('hubPlayUrl кодирует кириллицу', () => {
    const u = hubPlayUrl('Исполнитель', 'Когда ты улыбаешься')
    expect(u.startsWith(HUB_BASE + '/yt-stream?')).toBe(true)
    expect(param(u, 'title')).toBe('Когда ты улыбаешься')
  })

  it('hubScStreamUrl кладёт ссылку целиком в u', () => {
    const link = 'https://soundcloud.com/user/track?a=1&b=2'
    const u = hubScStreamUrl(link)
    expect(u.startsWith(HUB_BASE + '/sc-audio?')).toBe(true)
    expect(param(u, 'u')).toBe(link)
  })

  it('hubImg кодирует адрес картинки и отдаёт пусто на пустом', () => {
    const src = 'https://img.example/a b.jpg?x=1&y=2'
    expect(param(hubImg(src), 'u')).toBe(src)
    expect(hubImg()).toBe('')
    expect(hubImg('')).toBe('')
  })
})

/**
 * Ключи кэша. Функции `hubCacheKey` в коде нет — этот пункт плана в документе
 * №33 написан по памяти. Реальные ключи трека в api.ts два: `featureKey`
 * (кэш признаков для ИИ) и `aiKeyOf` (метки ИИ). Оба должны быть переносимыми:
 * ключ не имеет права зависеть от числового id трека, потому что на чистой
 * установке id другие (CONSTRAINTS.md, «Ключи данных — переносимые»).
 */
describe('featureKey', () => {
  it('склеивает artist|title в нижнем регистре', () => {
    expect(featureKey('Dylan Blake', 'Fatalism')).toBe('dylan blake|fatalism')
  })

  it('без artist подставляет Unknown', () => {
    expect(featureKey(undefined, 'Fatalism')).toBe('unknown|fatalism')
    expect(featureKey('', 'Fatalism')).toBe('unknown|fatalism')
  })

  it('без title оставляет пустую правую часть', () => {
    expect(featureKey('Dylan Blake')).toBe('dylan blake|')
  })

  it('не зависит от числового id — только artist и title', () => {
    const a = featureKey('Исполнитель', 'Когда ты улыбаешься')
    const b = featureKey('исполнитель', 'когда ты улыбаешься')
    expect(a).toBe(b)
    expect(a).toBe('исполнитель|когда ты улыбаешься')
  })
})

describe('unplayableKeyOf', () => {
  it('сводит & и запятую в исполнителе к одному ключу, но различает версии трека', () => {
    expect(unplayableKeyOf('Qura & pipenpodol', 'Night Dancer [SUPER SLOWED]')).toBe(unplayableKeyOf('Qura, pipenpodol', 'Night Dancer [SUPER SLOWED]'))
    expect(unplayableKeyOf('Qura & pipenpodol', 'Night Dancer [SUPER SLOWED]')).not.toBe(unplayableKeyOf('Qura & pipenpodol', 'Night Dancer [SLOWED]'))
  })
})

describe('aiKeyOf', () => {
  it('схлопывает пробелы и приводит к нижнему регистру', () => {
    expect(aiKeyOf('  Thomas   Mraz ', ' Rolling  Stoner ')).toBe('thomas mraz|rolling stoner')
  })

  it('пустые значения дают разделитель без содержимого', () => {
    expect(aiKeyOf()).toBe('|')
    expect(aiKeyOf('', '')).toBe('|')
  })
})

describe('aiBaseKeyFromKey', () => {
  it('ловит версию помеченного ИИ-трека того же артиста, не трогая других и обычных ремиксов', () => {
    const base = aiBaseKeyFromKey(aiKeyOf('DJ SENSX', 'zany - slowed'))
    expect(base).toBe('dj sensx|zany')
    expect(aiBaseKeyFromKey(aiKeyOf('dj sensx', 'Zany (Slowed)'))).toBe(base)
    expect(aiBaseKeyFromKey(aiKeyOf('DJ SENSX & WiNDeiL', 'Zany'))).toBe(base)
    expect(aiBaseKeyFromKey(aiKeyOf('DJ SENSX', 'Zany [Sped Up + Reverb]'))).toBe(base)
    expect(aiBaseKeyFromKey(aiKeyOf('Sean Slick', 'Zany'))).not.toBe(base)
    expect(aiBaseKeyFromKey(aiKeyOf('DJ SENSX', 'Zany (Original Mix)'))).not.toBe(base)
    expect(aiBaseKeyFromKey(aiKeyOf('DJ SENSX', 'Zany (Club Remix)'))).not.toBe(base)
  })

  it('для коротких названий (<2) и битых ключей возвращает пустую строку', () => {
    expect(aiBaseKeyFromKey(aiKeyOf('A', 'Я'))).toBe('')
    expect(aiBaseKeyFromKey('broken')).toBe('')
  })
})

describe('normWords', () => {
  it('нижний регистр, ё → е, пунктуация в пробел', () => {
    expect(normWords('Ёлка — Ты Знаешь!')).toBe('елка ты знаешь')
  })

  it('латиница и цифры сохраняются', () => {
    expect(normWords('Push The Feeling On (Radio Edit) 2')).toBe('push the feeling on radio edit 2')
  })

  it('пустой вход — пустая строка, а не падение', () => {
    expect(normWords('')).toBe('')
    expect(normWords(undefined as unknown as string)).toBe('')
  })
})

describe('simTitle', () => {
  it('одинаковые названия — 1', () => {
    expect(simTitle('Rolling Stoner', 'rolling stoner')).toBe(1)
  })

  it('пустое с любой стороны — 0', () => {
    expect(simTitle('', 'Rolling Stoner')).toBe(0)
    expect(simTitle('Rolling Stoner', '')).toBe(0)
    expect(simTitle('', '')).toBe(0)
  })

  it('кандидат начинается с запроса — не ниже 0.9', () => {
    // Реальный случай из чата №33: длинное «soundcloud-имя» ролика.
    expect(simTitle('push the feeling on', 'push the feeling on x hotel room')).toBeGreaterThanOrEqual(0.9)
  })

  it('кандидат содержит запрос целиком — не ниже 0.78', () => {
    expect(simTitle('addicted', 'serge devant addicted slowed reverb')).toBeGreaterThanOrEqual(0.78)
  })

  it('кириллица сравнивается так же, как латиница', () => {
    expect(simTitle('когда ты улыбаешься', 'когда ты улыбаешься slowed')).toBeGreaterThanOrEqual(0.9)
    expect(simTitle('когда ты улыбаешься', 'совсем другой трек')).toBeLessThan(0.5)
  })

  it('совсем чужие названия дают низкую похожесть', () => {
    expect(simTitle('Rolling Stoner', 'MONTAGEM ESTRELA')).toBeLessThan(0.4)
  })
})

describe('rankByTitle', () => {
  it('совпадение по названию весит больше, чем по артисту', () => {
    // Тот самый класс бага: «совпал артист» сам по себе не доказательство.
    const byTitle = { title: 'rolling stoner', artist: '' }
    const byArtist = { title: '', artist: 'rolling stoner' }
    const r = rankByTitle([byArtist, byTitle], 'rolling stoner')
    expect(r[0]).toBe(byTitle)
  })

  it('прослушивания добавляют не больше 0.15 — название важнее популярности', () => {
    const popular = { title: 'rolling stoner', artist: '', playCount: 1_000_000 }
    const exact = { title: 'rolling stoner', artist: 'rolling stoner' }
    // Без потолка популярность (1e6/200 = 5000) раздавила бы любое совпадение.
    const r = rankByTitle([popular, exact], 'rolling stoner')
    expect(r[0]).toBe(exact)
  })

  it('при равных названиях выше тот, у кого больше прослушиваний', () => {
    const few = { title: 'fatalism', artist: 'x', playCount: 1 }
    const many = { title: 'fatalism', artist: 'x', playCount: 50 }
    expect(rankByTitle([few, many], 'fatalism')[0]).toBe(many)
  })

  it('не мутирует входной массив', () => {
    const list = [{ title: 'b' }, { title: 'a' }]
    const copy = [...list]
    rankByTitle(list, 'a')
    expect(list).toEqual(copy)
  })

  it('пустой список — пустой результат', () => {
    expect(rankByTitle([], 'что угодно')).toEqual([])
  })

  it('треки без title и artist не роняют сортировку', () => {
    const bare = {}
    const named = { title: 'fatalism' }
    expect(rankByTitle([bare, named], 'fatalism')[0]).toBe(named)
  })
})

describe('hubWarm качество и hubListen technical', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('hubWarm передаёт выбранное качество q', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => '{"ready":true}' })
    vi.stubGlobal('fetch', fetchMock)
    await hubWarm('Thomas Mraz', 'Song', 'abc123XYZ09', 'eco')
    const url = new URL(String(fetchMock.mock.calls[0][0]))
    expect(url.pathname).toBe('/yt-warm')
    expect(url.searchParams.get('q')).toBe('eco')
    expect(url.searchParams.get('ytId')).toBe('abc123XYZ09')
  })

  it('hubListen передаёт technical: true только для технических событий', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => 'ok' })
    vi.stubGlobal('fetch', fetchMock)
    await hubListen({ type: 'skip', artist: 'A', title: 'B', technical: true })
    await hubListen({ type: 'skip', artist: 'A', title: 'B' })
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).technical).toBe(true)
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body)).technical).toBeUndefined()
  })
})
