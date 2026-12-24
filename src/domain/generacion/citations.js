// Citas del plan a partir de la respuesta de la IA (T50, DA-55, opción B). La IA
// cita por número de oración y no copia texto: el texto citado se arma acá con
// las oraciones que el servicio recuperó (retrieval.fragments[].sentences), así
// que siempre es el del documento. La obra y la página se copian del fragmento:
// el plan se muestra sin consultar la base del corpus.
//
// Las citas llegan validadas por planProposalResponseSchema (el fragmento fue
// enviado y las oraciones existen), así que no se revalidan.
function buildCitations(citations, retrieval) {
  const fragments = new Map((retrieval?.fragments ?? []).map((fragment) => [fragment.code, fragment]));
  return citations.map((citation, position) => {
    const fragment = fragments.get(citation.fragment_code);
    return {
      field: citation.field,
      position,
      fragmentCode: fragment.code,
      fragmentId: fragment.fragment_id,
      documentId: fragment.document_id,
      title: fragment.title,
      organization: fragment.organization,
      year: fragment.year,
      page: fragment.page,
      url: fragment.url,
      sentenceNumbers: citation.sentences,
      // La oración N es el elemento N - 1.
      sentences: citation.sentences.map((number) => fragment.sentences[number - 1]),
    };
  });
}

module.exports = { buildCitations };
