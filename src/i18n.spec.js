import { describe, it, expect } from 'vitest'
import { LANGUAGES, STRINGS, pickLanguage, translator } from './i18n.js'

describe('panel translations', () => {
  it('has every word in every language, with the same placeholders', () => {
    const keys = Object.keys(STRINGS.en)
    const placeholders = (text) => (text.match(/\{\w+\}/g) || []).sort().join()
    for (const language of LANGUAGES) {
      expect(Object.keys(STRINGS[language]).sort(), language).toEqual([...keys].sort())
      for (const key of keys) {
        expect(STRINGS[language][key].trim(), `${language}.${key}`).not.toBe('')
        expect(placeholders(STRINGS[language][key]), `${language}.${key}`).toBe(placeholders(STRINGS.en[key]))
      }
    }
  })

  it('follows the first of the phone\'s languages that it speaks', () => {
    expect(pickLanguage(['ro-RO', 'en-US'])).toBe('ro')
    expect(pickLanguage(['ja-JP', 'de-AT'])).toBe('de')
    expect(pickLanguage(['ja-JP'])).toBe('en')
    expect(pickLanguage([])).toBe('en')
  })

  it('fills in placeholders', () => {
    expect(translator('ro')('photos_added', { count: 3 })).toBe('3 poze adăugate')
    expect(translator('xx')('pair')).toBe('Pair')
  })
})
