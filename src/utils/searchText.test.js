const { matchesSearch, sameName } = require('./searchText');

describe('searchText', () => {
  it.each([
    ['Maní sin sal', 'mani'],
    ['Maní sin sal', 'MANÍ'],
    ['Brócoli', 'brocoli'],
    ['Limon', 'limón'],
    ['Masa para lasaña', 'lasana'],
    ['Pasta de maní', '  mani '],
  ])('"%s" cumple la búsqueda "%s"', (name, search) => {
    expect(matchesSearch(name, search)).toBe(true);
  });

  // La misma letra puede llegar compuesta o como letra más tilde.
  it('no depende de cómo venga codificada la tilde', () => {
    expect(matchesSearch('Maní'.normalize('NFD'), 'maní'.normalize('NFC'))).toBe(true);
    expect(sameName('Kéfir'.normalize('NFD'), 'Kéfir'.normalize('NFC'))).toBe(true);
  });

  it.each([undefined, null, ''])('sin búsqueda (%s) cumplen todos', (search) => {
    expect(matchesSearch('Leche', search)).toBe(true);
  });

  it('no tolera errores de tipeo', () => {
    expect(matchesSearch('Maní', 'manni')).toBe(false);
  });

  it('dos nombres son el mismo sin mirar tildes ni mayúsculas, pero completos', () => {
    expect(sameName('Kefir', 'KÉFIR')).toBe(true);
    expect(sameName('Kéfir', 'Kéfir de cabra')).toBe(false);
  });
});
