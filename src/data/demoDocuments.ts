import type {
  StudyDocument,
  HighlightAnnotation,
  Flashcard,
  GlossaryTerm,
} from '../types/study';

export const INITIAL_DOCUMENTS: StudyDocument[] = [
  {
    id: 'doc-physio-2026',
    title: 'Människans Fysiologi & Kognitiva Processer',
    fileName: 'Manniskans_Fysiologi_Kompendium_v4.pdf',
    author: 'Prof. Karin Lindström, Institutionen för Fysiologi',
    courseCode: 'MED-204',
    addedAt: '2026-11-08T09:15:00.000Z',
    lastOpenedAt: '2026-11-10T05:30:00.000Z',
    pageCount: 4,
    syncStatus: 'cached_offline',
    workspaceFolder: 'StudieLäsare AI Workspace',
    pages: [
      {
        pageNumber: 1,
        title: 'Kapitel 1: Syretransport, Hemoglobin & Bohreffekten',
        paragraphs: [
          {
            id: 'p1-1',
            text: '1.1 Hemoglobinets allosteriska reglering och syrebindning',
            isHeading: true,
          },
          {
            id: 'p1-2',
            text: 'Hemoglobin (Hb) är ett tetramert metalloprotein i erytrocyterna som transporterar syrgas från lungornas alveoler till kroppens metabolt aktiva vävnader (Perutz, 1970). Varje subenhet innehåller en hemgrupp med en central tvåvärd järnjon som reversibelt kan binda en syremolekyl.',
          },
          {
            id: 'p1-3',
            text: 'Bindningen av syre uppvisar positiv kooperativitet: när den första syremolekylen binder till deoxihemoglobin övergår proteinet från den spända T-formen (tense) till den avslappnade R-formen (relaxed) (Monod, Wyman, & Changeux, 1965, p. 88). Detta ger syredissociationskurvan dess karakteristiska sigmoida form.',
          },
          {
            id: 'p1-4',
            text: 'Bohreffekten beskriver hur ett sänkt pH-värde (ökad vätejonkoncentration) och ett förhöjt partialtryck av koldioxid (pCO2) minskar hemoglobinets affinitet för syre (Bohr, Hasselbalch, & Krogh, 1904). I arbetande skelettmuskulatur frisätts mjölksyra och koldioxid, vilket förskjuter dissociationskurvan åt höger och underlättar syrgasavlämningen exakt där behovet är som störst.',
          },
          {
            id: 'p1-5',
            text: 'Dessutom spelar 2,3-bisfosfoglycerat (2,3-BPG) en avgörande roll vid anpassning till hög höjd eller kronisk hypoxi genom att stabilisera T-konformationen och öka frisättningen av syre till perifera vävnader (Benesch & Benesch, 1967).',
          },
          {
            id: 'p1-6',
            text: '1.2 Koldioxidtransport och Haldane-effekten i lungkapillärerna',
            isHeading: true,
          },
          {
            id: 'p1-7',
            text: 'Koldioxid transporteras i blodet i tre former: fysikaliskt löst (cirka 7 procent), bundet till hemoglobin som karbaminohemoglobin (cirka 23 procent) samt som vätekarbonatjoner (HCO3-, cirka 70 procent) efter katalys av enzymet karbanhydras i erytrocyterna (West et al., 2021, pp. 74–78).',
          },
        ],
        ocrText:
          'TABELL 1.1 (OCR-extraherad figurdata): P50-värde normalt artärblod = 26,6 mmHg vid pH 7,40 och temperatur 37°C. Vid pH 7,20 (acidos) stiger P50 till 33,2 mmHg (högerförskjutning enligt Christian Bohr).',
        isOcrScanned: true,
        hasScannedDiagram: true,
        diagramCaption:
          'Figur 1.1: Syrgasdissociationskurva med högerförskjutning vid sänkt pH (Bohreffekten) och ökad koncentration av 2,3-BPG.',
      },
      {
        pageNumber: 2,
        title: 'Kapitel 2: Synaptisk Plasticitet & Minneskonsolidering',
        paragraphs: [
          {
            id: 'p2-1',
            text: '2.1 Långtidspotentiering (LTP) i Hippocampus',
            isHeading: true,
          },
          {
            id: 'p2-2',
            text: 'Synaptisk plasticitet utgör den cellulära grunden för inlärning och deklarativt minne i hjärnans temporallob. Långtidspotentiering (LTP) är en varaktig förstärkning av signalöverföringen mellan två neuroner som aktiveras synkront enligt Donald Hebbs princip.',
          },
          {
            id: 'p2-3',
            text: 'I glutamaterga synapser i hippocampus CA1-region samverkar AMPA-receptorer och NMDA-receptorer. Vid normal lågfrekvent stimulering blockeras NMDA-receptorns jonkanal av en extracellulär magnesiumjon (Mg2+).',
          },
          {
            id: 'p2-4',
            text: 'När postsynaptiska membranet depolariseras kraftigt genom upprepad aktivering av AMPA-receptorer stöts magnesiumjonen bort. Detta tillåter kalciumjoner (Ca2+) att strömma in i den postsynaptiska cellen, vilket aktiverar intracellulära proteinkinaser som CaMKII och leder till att fler AMPA-receptorer infogas i synapsmembranet.',
          },
          {
            id: 'p2-5',
            text: 'Sen fas av LTP (L-LTP) kräver nysyntes av proteiner och aktivering av transkriptionsfaktorn CREB i cellkärnan, vilket skapar strukturella förändringar i dendrittaggarna under sömnens djupsömnfaser.',
          },
          {
            id: 'p2-6',
            text: '2.2 Systemkonsolidering mellan Hippocampus och Neocortex',
            isHeading: true,
          },
          {
            id: 'p2-7',
            text: 'Under slow-wave-sömn (SWS) genererar hippocampus högfrekventa sharp-wave ripples som reaktiverar nyligen inlärda neuronala spår. Denna dialog med prefrontala cortex överför gradvis episodiska minnen till stabila kortikala nätverk.',
          },
        ],
      },
      {
        pageNumber: 3,
        title: 'Kapitel 3: Cellulär Energiomsättning & Mitokondriell ATP-syntes',
        paragraphs: [
          {
            id: 'p3-1',
            text: '3.1 Oxidativ fosforylering och kemiosmotisk koppling',
            isHeading: true,
          },
          {
            id: 'p3-2',
            text: 'Mitokondriens inre membran huserar elektrontransportkedjans fyra proteinkomplex (Komplex I–IV) samt enzymet ATP-syntas. Elektroner från reducerade koenzymer (NADH och FADH2) bildade i citronsyracykeln vandrar stegvis till molekylärt syre som reduceras till vatten.',
          },
          {
            id: 'p3-3',
            text: 'Den frigjorda energin används för att pumpa protoner (H+) från mitokondriematrix ut till det intermembranösa rummet. Detta skapar en elektrokemisk protongradient (proton-motive force) bestående av både en pH-skillnad och en elektrisk membranpotential.',
          },
          {
            id: 'p3-4',
            text: 'När protonerna flödar tillbaka in i matrix genom F0-kanalen på ATP-syntas drivs en mekanisk rotation av F1-enheten som katalyserar fosforyleringen av ADP och oorganiskt fosfat (Pi) till adenosintrifosfat (ATP).',
          },
          {
            id: 'p3-5',
            text: '3.2 Reglering av cellandningen via energiladdning',
            isHeading: true,
          },
          {
            id: 'p3-6',
            text: 'Hastigheten i citronsyracykeln och den oxidativa fosforyleringen styrs tätt av kvoten mellan ATP och ADP. Vid högt muskelarbete stiger koncentrationen av ADP och AMP, vilket allosteriskt aktiverar nyckelenzymer som fosfofruktokinas-1 och isocitratdehydrogenas.',
          },
        ],
      },
      {
        pageNumber: 4,
        title: 'Bilaga A: Inskannat Laborationsblad — Spirometri & Blodgasanalys',
        paragraphs: [
          {
            id: 'p4-1',
            text: '4.1 Klinisk fallstudie och skannade mätvärden (Kräver OCR-verifiering)',
            isHeading: true,
          },
          {
            id: 'p4-2',
            text: 'Denna sida redovisar ett kliniskt laborationsprotokoll från arbetsfysiologisk diagnostik med spirometri och arteriell blodgasanalys.',
          },
          {
            id: 'p4-3',
            text: 'Patientfall: 28-årig uthållighetsidrottare vid submaximal belastning på ergometercykel (240 Watt). Arteriell blodgas visar pH 7,26, pO2 12,8 kPa, pCO2 5,9 kPa och laktat 6,4 mmol/L.',
          },
          {
            id: 'p4-4',
            text: 'Tolkningsriktlinjer: En normal FEV1/FVC-kvot överstiger 0,70 hos unga vuxna. Vid obstruktiv lungsjukdom sjunker FEV1 oproportionerligt mycket i förhållande till FVC, medan restriktiv nedsättning sänker båda volymerna parallellt.',
          },
        ],
        ocrText:
          'LABBPROTOKOLL #409-B (Inskannad bilaga): FEV1 = 4,65 L (104% av förväntat), FVC = 5,50 L, FEV1/FVC-kvot = 0,85. Maximal syreupptagningsförmåga VO2max uppmätt till 64,2 ml/kg/min.',
        isOcrScanned: false,
        hasScannedDiagram: true,
        diagramCaption:
          'Inskannat spirometriprotokoll: Flöde-volymkurva och blodgastabell (Redo för AI OCR-skanning).',
      },
    ],
  },
  {
    id: 'doc-ml-2026',
    title: 'Tillämpad Maskininlärning & Transformer-arkitekturer',
    fileName: 'Maskininlarning_Transformers_Föreläsning.pdf',
    author: 'Docent Erik Sjöberg, KTH Datavetenskap',
    courseCode: 'DD-2424',
    addedAt: '2026-11-02T14:20:00.000Z',
    lastOpenedAt: '2026-11-09T18:10:00.000Z',
    pageCount: 2,
    pages: [
      {
        pageNumber: 1,
        title: 'Föreläsning 1: Self-Attention & Kontextuella Inbäddningar',
        paragraphs: [
          {
            id: 'ml1-1',
            text: '1.1 Scaled Dot-Product Attention i detalj',
            isHeading: true,
          },
          {
            id: 'ml1-2',
            text: 'Till skillnad från rekurrenta neurala nätverk (RNN) bearbetar Transformer-modellen hela sekvensen av tokens parallellt. Kärnan utgörs av self-attention-mekanismen som beräknar vikter mellan varje par av ord i en sekvens oavsett avstånd.',
          },
          {
            id: 'ml1-3',
            text: 'För varje indata-vektor projiceras tre vektorer via lärbara viktmatriser: Query (Q), Key (K) och Value (V). Skalärprodukten mellan Query och Key divideras med kvadratroten ur dimensionen dk för att motverka försvinnande gradienter vid softmax-normalisering.',
          },
        ],
        ocrText:
          'Formel (OCR): Attention(Q, K, V) = softmax((Q * K^T) / sqrt(d_k)) * V. Multi-Head Attention kombinerar h parallella projektionshuvuden.',
        isOcrScanned: true,
      },
      {
        pageNumber: 2,
        title: 'Föreläsning 2: Optimering, Regularisering & Finjustering',
        paragraphs: [
          {
            id: 'ml2-1',
            text: '2.1 AdamW, Layer Normalization och Residualkopplingar',
            isHeading: true,
          },
          {
            id: 'ml2-2',
            text: 'Djupa transformer-block stabiliseras genom residualkopplingar (skip connections) och Layer Normalization. Under träning används AdamW-optimeraren som frikopplar viktdegradering (weight decay) från den adaptiva gradientuppdateringen.',
          },
        ],
      },
    ],
    syncStatus: 'synced',
    workspaceFolder: 'StudieLäsare AI Workspace',
  },
];

export const INITIAL_HIGHLIGHTS: HighlightAnnotation[] = [];


export const INITIAL_FLASHCARDS: Flashcard[] = [];

export const INITIAL_GLOSSARY: GlossaryTerm[] = [
  {
    id: 'gl-demo-1',
    documentId: 'doc-physio-2026',
    pageNumber: 1,
    term: 'Positiv kooperativitet',
    englishEquivalent: 'Positive cooperativity',
    definition:
      'Egenskap hos multimera proteiner där bindning av en ligand till en subenhet ökar affiniteten för efterföljande ligander på övriga subenheter.',
    contextSentence:
      'Hemoglobinets positiva kooperativitet förklarar varför syremättnaden stiger brant vid måttliga ökningar i partialtryck.',
    createdAt: '2026-11-09T10:25:00.000Z',
  },
  {
    id: 'gl-demo-2',
    documentId: 'doc-physio-2026',
    pageNumber: 1,
    term: 'P50-värde',
    englishEquivalent: 'P50 oxygen tension',
    definition:
      'Det syrgaspartialtryck (pO2) vid vilket hemoglobinet är mättat till exakt 50 procent med syrgas.',
    contextSentence:
      'Ett förhöjt P50-värde indikerar minskad syreaffinitet och en högerförskjuten dissociationskurva.',
    createdAt: '2026-11-09T10:26:00.000Z',
  },
  {
    id: 'gl-demo-3',
    documentId: 'doc-physio-2026',
    pageNumber: 2,
    term: 'Långtidspotentiering (LTP)',
    englishEquivalent: 'Long-Term Potentiation',
    definition:
      'Aktivitetberoende och varaktig ökning av synaptisk styrka efter högfrekvent stimulering, central för minnesbildning.',
    contextSentence:
      'Kortvarig LTP beror på rekrytering av AMPA-receptorer, medan sen LTP kräver proteinsyntes.',
    createdAt: '2026-11-09T11:50:00.000Z',
  },
];
