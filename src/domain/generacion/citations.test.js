const { buildCitations } = require('./citations');

const fragment = (code, overrides = {}) => ({
  code,
  fragment_id: `frag-${code}`,
  document_id: `doc-${code}`,
  title: `Guía ${code}`,
  organization: 'Ministerio de Salud (ficticio)',
  year: 2020,
  page: 12,
  url: `https://example.org/${code}.pdf`,
  score: 0.9,
  sentences: ['Primera oración.', 'Segunda oración.', 'Tercera oración.'],
  ...overrides,
});

describe('buildCitations — texto citado armado con las oraciones recuperadas (DA-55)', () => {
  it('la oración N es el elemento N - 1 del fragmento, y copia la obra y la página', () => {
    const [citation] = buildCitations(
      [{ field: 'situational_diagnosis', fragment_code: 'F1', sentences: [3, 1] }],
      { fragments: [fragment('F1')] },
    );

    expect(citation).toEqual({
      field: 'situational_diagnosis',
      position: 0,
      fragmentCode: 'F1',
      fragmentId: 'frag-F1',
      documentId: 'doc-F1',
      title: 'Guía F1',
      organization: 'Ministerio de Salud (ficticio)',
      year: 2020,
      page: 12,
      url: 'https://example.org/F1.pdf',
      sentenceNumbers: [3, 1],
      sentences: ['Tercera oración.', 'Primera oración.'],
    });
  });

  it('conserva el orden de la respuesta y admite varias citas del mismo fragmento', () => {
    const citations = buildCitations(
      [
        { field: 'contextual_recommendations', fragment_code: 'F2', sentences: [1] },
        { field: 'situational_diagnosis', fragment_code: 'F1', sentences: [2] },
        { field: 'contextual_recommendations', fragment_code: 'F2', sentences: [2] },
      ],
      { fragments: [fragment('F1'), fragment('F2', { page: 40 })] },
    );

    expect(citations.map(({ position, fragmentCode, page, sentences }) => ({ position, fragmentCode, page, sentences }))).toEqual([
      { position: 0, fragmentCode: 'F2', page: 40, sentences: ['Primera oración.'] },
      { position: 1, fragmentCode: 'F1', page: 12, sentences: ['Segunda oración.'] },
      { position: 2, fragmentCode: 'F2', page: 40, sentences: ['Segunda oración.'] },
    ]);
  });

  it('sin citas no hay filas, aunque no haya recuperación', () => {
    expect(buildCitations([], undefined)).toEqual([]);
    expect(buildCitations([], { fragments: [fragment('F1')] })).toEqual([]);
  });
});
