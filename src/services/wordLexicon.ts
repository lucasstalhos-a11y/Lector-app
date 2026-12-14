export type SupportedWordLang = 'sv' | 'en' | 'it' | 'es';

export interface WordRegisterProfile {
  everyday: number; // 0-100
  formal: number; // 0-100
  specialized: number; // 0-100
  domainLabel: string;
}

export interface RichWordExplanation {
  word: string;
  lemma: string;
  language: SupportedWordLang;
  partOfSpeech: string;
  translationEquivalent: string;
  synonyms: string[];
  meaning: string;
  usageContext: string;
  registerProfile: WordRegisterProfile;
  examples: [string, string, string];
  sourceName?: string;
  sourceUrl?: string;
}

interface LexiconEntry {
  lemma: string;
  language: SupportedWordLang;
  partOfSpeech: string;
  translationEquivalent: string;
  synonyms: string[];
  meaning: string;
  usageContext: string;
  registerProfile: WordRegisterProfile;
  examples: [string, string, string];
}

/**
 * Omfattande svenskt och engelskt lexikon för akademiska ord, allmänna ord och facktermer.
 * Varje post förklarar:
 * 1) Vad ordet faktiskt betyder (lexikalisk definition)
 * 2) I vilket sammanhang ordet kan användas (register, domän och funktion)
 * 3) Tre (3) konkreta exempelmeningar i olika sammanhang på rätt språk (svenska eller engelska).
 */
export const CURATED_LEXICON: Record<string, LexiconEntry> = {
  // === ENGELSKA ORD (Förklaras helt på engelska) ===
  tense: {
    lemma: 'tense',
    language: 'en',
    partOfSpeech: 'Adjective / Noun',
    translationEquivalent: 'spänd / tempus',
    synonyms: ['tight', 'rigid', 'strained', 'stretched'],
    meaning:
      'Stretched tight or rigid; unable to relax because of nervousness, anxiety, or physical strain. In biochemistry, the "tense" (T) state refers to the tightly constrained conformation of an allosteric protein with lower binding affinity.',
    usageContext:
      'Used in everyday English to describe muscles that feel tight or situations and people feeling anxious. Also used in structural mechanics (tense cables), biochemistry (T-state of hemoglobin), and grammar (verb tense indicating time).',
    registerProfile: {
      everyday: 85,
      formal: 80,
      specialized: 70,
      domainLabel: 'General English, Structural & Biochemistry',
    },
    examples: [
      'After sitting at the desk all day, her shoulders felt stiff and tense.',
      'The atmosphere in the courtroom grew tense as the jury prepared to announce the verdict.',
      'In deoxygenated blood, salt bridges hold hemoglobin in its tense (T) conformation.',
    ],
  },
  relaxed: {
    lemma: 'relaxed',
    language: 'en',
    partOfSpeech: 'Adjective / Verb (past)',
    translationEquivalent: 'avslappnad / uppluckrad',
    synonyms: ['calm', 'unhurried', 'loose', 'at ease'],
    meaning:
      'Free from physical tension, stress, or anxiety; calm and comfortable. When describing rules or physical structures, it means less strict or less tightly constrained.',
    usageContext:
      'Commonly used in everyday conversation to describe a person’s mood, body posture, or a casual environment. In molecular biology and physics, "relaxed state" describes a low-strain configuration where binding sites are open and accessible.',
    registerProfile: {
      everyday: 95,
      formal: 75,
      specialized: 65,
      domainLabel: 'Everyday English & Molecular Physics',
    },
    examples: [
      'We spent a relaxed afternoon reading by the lake without any schedule.',
      'Make sure your jaw and shoulders stay relaxed while practicing breathing exercises.',
      'Once oxygen binds to the first subunit, the protein shifts into its relaxed (R) state.',
    ],
  },
  attention: {
    lemma: 'attention',
    language: 'en',
    partOfSpeech: 'Noun',
    translationEquivalent: 'uppmärksamhet / fokus',
    synonyms: ['focus', 'concentration', 'awareness', 'notice'],
    meaning:
      'The mental faculty of selectively concentrating on a specific aspect of information, an object, or a task while ignoring other perceivable stimuli.',
    usageContext:
      'Used broadly in everyday speech ("pay attention"), psychology and neuroscience (selective or sustained attention), healthcare ("medical attention"), and machine learning (the attention mechanism that weights relationships between tokens).',
    registerProfile: {
      everyday: 95,
      formal: 90,
      specialized: 85,
      domainLabel: 'General English, Psychology & AI',
    },
    examples: [
      'The speaker captured the audience’s attention with a surprising opening question.',
      'Patients with acute symptoms require immediate medical attention at the clinic.',
      'In neural networks, an attention layer computes how strongly each word relates to others in a sentence.',
    ],
  },
  'self-attention': {
    lemma: 'self-attention',
    language: 'en',
    partOfSpeech: 'Noun (Machine Learning & Cognitive Science)',
    translationEquivalent: 'självuppmärksamhet',
    synonyms: ['intra-attention', 'contextual weighting'],
    meaning:
      'A computational mechanism that relates different positions of a single sequence in order to compute a contextualized representation of that sequence.',
    usageContext:
      'Used primarily in deep learning, natural language processing (NLP), and computer vision when describing how Transformer models weigh the relevance of every token relative to all other tokens in the same input.',
    registerProfile: {
      everyday: 15,
      formal: 55,
      specialized: 98,
      domainLabel: 'Artificial Intelligence & Deep Learning',
    },
    examples: [
      'Self-attention allows the model to connect a pronoun like "it" to the correct noun earlier in the sentence.',
      'Unlike recurrent networks, self-attention processes all words in a paragraph simultaneously.',
      'Vision Transformers divide an image into patches and apply self-attention across the entire grid.',
    ],
  },
  scaled: {
    lemma: 'scale',
    language: 'en',
    partOfSpeech: 'Adjective / Verb (past)',
    translationEquivalent: 'skalad / anpassad i storlek',
    synonyms: ['proportional', 'resized', 'normalized', 'adjusted'],
    meaning:
      'Adjusted in size, amount, or magnitude according to a fixed ratio or proportion so that values remain balanced or comparable.',
    usageContext:
      'Used in mathematics, engineering, architecture ("scaled model"), business ("scaled operations"), and statistics when dividing or multiplying values by a constant factor to keep them within a stable range.',
    registerProfile: {
      everyday: 60,
      formal: 85,
      specialized: 90,
      domainLabel: 'Mathematics, Engineering & Business',
    },
    examples: [
      'The architect presented a scaled 3D model of the new concert hall at a 1:100 ratio.',
      'After the pilot succeeded, the company scaled the service to twelve European countries.',
      'Dot products are scaled by the square root of the dimension to prevent overly large values.',
    ],
  },
  'dot-product': {
    lemma: 'dot product',
    language: 'en',
    partOfSpeech: 'Noun (Linear Algebra)',
    translationEquivalent: 'skalärprodukt',
    synonyms: ['scalar product', 'inner product'],
    meaning:
      'An algebraic operation that takes two equal-length sequences of numbers (vectors), multiplies their corresponding entries, and sums those products to produce a single number.',
    usageContext:
      'Used in linear algebra, physics (calculating work from force and displacement), 3D computer graphics (lighting angles), and machine learning (measuring similarity between embedding vectors).',
    registerProfile: {
      everyday: 10,
      formal: 50,
      specialized: 95,
      domainLabel: 'Linear Algebra, Physics & Machine Learning',
    },
    examples: [
      'If two vectors are perpendicular to each other, their dot product is exactly zero.',
      'In 3D game engines, the dot product between a surface normal and a light vector determines brightness.',
      'The similarity between a query vector and a key vector is measured using their dot product.',
    ],
  },
  tokens: {
    lemma: 'token',
    language: 'en',
    partOfSpeech: 'Noun (plural)',
    translationEquivalent: 'textenheter / symboler / polletter',
    synonyms: ['units', 'symbols', 'vouchers', 'markers'],
    meaning:
      'Individual pieces, symbols, or objects that represent something else—such as a physical voucher, a digital security key, or discrete text units (words or subwords) processed by a computer.',
    usageContext:
      'Used in everyday English ("as a token of appreciation"), cybersecurity ("authentication tokens"), economics, and linguistics/NLP where text is split into word or subword tokens.',
    registerProfile: {
      everyday: 65,
      formal: 80,
      specialized: 95,
      domainLabel: 'General English, Computing & Linguistics',
    },
    examples: [
      'She gave him a small book as a token of her gratitude for his help.',
      'The server issues a temporary security token when a user logs into their account.',
      'Language models break long sentences into smaller subword tokens before processing them.',
    ],
  },
  query: {
    lemma: 'query',
    language: 'en',
    partOfSpeech: 'Noun / Verb',
    translationEquivalent: 'fråga / sökförfrågan',
    synonyms: ['question', 'inquiry', 'search request'],
    meaning:
      'A question asked to obtain information or clarify a doubt; in computing, a precise request for data or information from a database or search system.',
    usageContext:
      'Used in formal communication ("customer queries"), journalism, database engineering (SQL queries), search engines, and information retrieval systems.',
    registerProfile: {
      everyday: 70,
      formal: 90,
      specialized: 90,
      domainLabel: 'General English, Databases & Information Retrieval',
    },
    examples: [
      'Please send any queries regarding the conference schedule to the organizing committee.',
      'The librarian helped the student refine her search query to find peer-reviewed articles.',
      'A well-indexed database can answer a complex query in just a few milliseconds.',
    ],
  },
  key: {
    lemma: 'key',
    language: 'en',
    partOfSpeech: 'Noun / Adjective',
    translationEquivalent: 'nyckel / avgörande',
    synonyms: ['crucial', 'essential', 'identifier', 'index'],
    meaning:
      'A metal instrument used to open a lock; figuratively, something of crucial importance, or a unique identifier used to look up, match, or decode information.',
    usageContext:
      'Used universally in everyday life (house key, piano key), formal writing ("a key factor"), cartography (map key/legend), cryptography, and computer data structures (key-value pairs).',
    registerProfile: {
      everyday: 100,
      formal: 95,
      specialized: 90,
      domainLabel: 'Everyday English, Cryptography & Computing',
    },
    examples: [
      'He realized he had left his house key on the kitchen counter.',
      'Regular sleep and nutrition are key factors in maintaining long-term health.',
      'In a dictionary data structure, each unique key maps directly to a stored value.',
    ],
  },
  value: {
    lemma: 'value',
    language: 'en',
    partOfSpeech: 'Noun / Verb',
    translationEquivalent: 'värde / betydelse / uppskatta',
    synonyms: ['worth', 'importance', 'magnitude', 'content'],
    meaning:
      'The regard that something is held to deserve; the usefulness, monetary worth, or numerical quantity assigned to a variable or data entry.',
    usageContext:
      'Used across everyday conversation, economics and finance ("market value"), ethics ("core values"), mathematics ("numerical value"), and programming (the actual data retrieved when a key is matched).',
    registerProfile: {
      everyday: 98,
      formal: 95,
      specialized: 90,
      domainLabel: 'General English, Economics, Math & Computing',
    },
    examples: [
      'Good friends value honesty and trust above almost everything else.',
      'The antique clock had far more sentimental value than monetary worth.',
      'When the sensor is calibrated, it reports the temperature value in degrees Celsius.',
    ],
  },
  skip: {
    lemma: 'skip',
    language: 'en',
    partOfSpeech: 'Verb / Noun',
    translationEquivalent: 'hoppa över / förbigå',
    synonyms: ['bypass', 'omit', 'pass over', 'jump'],
    meaning:
      'To move lightly by stepping and hopping, or to pass over and leave out a step, item, or stage in a sequence and proceed directly to the next.',
    usageContext:
      'Used in everyday speech ("skip breakfast", "skip a song"), education, and engineering/deep learning ("skip connections" that bypass intermediate layers to preserve signal flow).',
    registerProfile: {
      everyday: 95,
      formal: 65,
      specialized: 75,
      domainLabel: 'Everyday English & Neural Network Architecture',
    },
    examples: [
      'Try not to skip breakfast before an early morning workout.',
      'You can skip the introductory chapter if you already know the basic terminology.',
      'Skip connections allow gradients to flow directly across many layers without vanishing.',
    ],
  },
  connections: {
    lemma: 'connection',
    language: 'en',
    partOfSpeech: 'Noun (plural)',
    translationEquivalent: 'kopplingar / förbindelser / samband',
    synonyms: ['links', 'bonds', 'relationships', 'junctions'],
    meaning:
      'Relationships or links in which a person, thing, or idea is associated with or physically joined to something else.',
    usageContext:
      'Used in travel ("flight connections"), human relationships, telecommunications ("internet connection"), neuroscience (synaptic connections), and electrical/computer engineering.',
    registerProfile: {
      everyday: 95,
      formal: 90,
      specialized: 85,
      domainLabel: 'General English, Networking & Neuroscience',
    },
    examples: [
      'Because the first train was delayed, several passengers missed their onward connections.',
      'The historian traced the cultural connections between the two coastal cities.',
      'Learning new skills strengthens synaptic connections between neurons in the brain.',
    ],
  },
  layer: {
    lemma: 'layer',
    language: 'en',
    partOfSpeech: 'Noun / Verb',
    translationEquivalent: 'lager / skikt',
    synonyms: ['stratum', 'sheet', 'tier', 'level'],
    meaning:
      'A sheet, quantity, or thickness of material—typically one of several—covering a surface or body; or a distinct level within an organized system or hierarchy.',
    usageContext:
      'Used in everyday life (layers of clothing, cake layers), geology and atmospheric science (ozone layer), anatomy (skin layers), and software/AI (layers of a neural network).',
    registerProfile: {
      everyday: 95,
      formal: 85,
      specialized: 90,
      domainLabel: 'Everyday English, Geology, Anatomy & Computing',
    },
    examples: [
      'A thin layer of fresh snow covered the rooftops by morning.',
      'When hiking in the mountains, it is best to wear several breathable layers of clothing.',
      'Each layer in a deep neural network extracts progressively more abstract features.',
    ],
  },
  normalization: {
    lemma: 'normalization',
    language: 'en',
    partOfSpeech: 'Noun',
    translationEquivalent: 'normalisering / standardisering',
    synonyms: ['standardization', 'calibration', 'rescaling'],
    meaning:
      'The process of bringing something back to a normal or standard state; in mathematics and statistics, adjusting values measured on different scales to a common standard scale.',
    usageContext:
      'Used in diplomacy and sociology ("normalization of relations"), audio engineering (adjusting volume peaks), database design, and machine learning (stabilizing activations via Layer or Batch Normalization).',
    registerProfile: {
      everyday: 30,
      formal: 80,
      specialized: 95,
      domainLabel: 'Statistics, Signal Processing & Machine Learning',
    },
    examples: [
      'The treaty marked the gradual normalization of trade relations between the two nations.',
      'Audio normalization ensures that all podcast episodes play at a consistent volume level.',
      'Layer normalization keeps neuron activations centered around zero with unit variance.',
    ],
  },
  weight: {
    lemma: 'weight',
    language: 'en',
    partOfSpeech: 'Noun / Verb',
    translationEquivalent: 'vikt / tyngd / betydelse',
    synonyms: ['heaviness', 'mass', 'importance', 'coefficient'],
    meaning:
      'A body’s relative mass or the quantity of matter contained by it, giving rise to a downward force; figuratively, the relative importance or numerical multiplier assigned to a factor.',
    usageContext:
      'Used in everyday life (body weight, lifting weights), physics, figuratively in arguments ("carry weight"), and in statistics/AI where weights determine how strongly each input influences an outcome.',
    registerProfile: {
      everyday: 100,
      formal: 90,
      specialized: 90,
      domainLabel: 'General English, Physics, Statistics & AI',
    },
    examples: [
      'Make sure the luggage does not exceed the airline’s maximum weight limit.',
      'The committee gave great weight to the environmental impact report.',
      'During training, the algorithm adjusts each synaptic weight to minimize prediction error.',
    ],
  },
  decay: {
    lemma: 'decay',
    language: 'en',
    partOfSpeech: 'Verb / Noun',
    translationEquivalent: 'avklingande / nedbrytning / sönderfall',
    synonyms: ['decline', 'deterioration', 'decomposition', 'attenuation'],
    meaning:
      'To gradually decrease in strength, size, quality, or quantity; in biology, to rot or decompose; in physics and mathematics, to diminish progressively over time.',
    usageContext:
      'Used in biology and dentistry ("tooth decay"), nuclear physics ("radioactive decay"), acoustics (sound decay), and optimization algorithms ("weight decay" which gradually shrinks parameters to prevent overfitting).',
    registerProfile: {
      everyday: 75,
      formal: 85,
      specialized: 90,
      domainLabel: 'Biology, Physics, Acoustics & Optimization',
    },
    examples: [
      'Fallen leaves on the forest floor slowly decay and enrich the soil with nutrients.',
      'Carbon-14 undergoes radioactive decay at a predictable rate used to date ancient artifacts.',
      'Applying weight decay during optimization prevents model parameters from growing too large.',
    ],
  },
  force: {
    lemma: 'force',
    language: 'en',
    partOfSpeech: 'Noun / Verb',
    translationEquivalent: 'kraft / styrka / tvinga',
    synonyms: ['strength', 'power', 'energy', 'compel'],
    meaning:
      'Strength or energy as an attribute of physical action or movement; in physics, any interaction that, when unopposed, changes the motion of an object ($F = ma$).',
    usageContext:
      'Used in everyday speech, physics and mechanics (gravitational force, proton-motive force), law ("in force"), and organizational contexts ("workforce", "task force").',
    registerProfile: {
      everyday: 95,
      formal: 95,
      specialized: 95,
      domainLabel: 'General English, Physics & Law',
    },
    examples: [
      'The wind blew with such force that several tree branches snapped.',
      'The new safety regulations will come into force at the beginning of next month.',
      'In mitochondria, the electrochemical gradient creates a proton-motive force that drives ATP synthesis.',
    ],
  },
  ripples: {
    lemma: 'ripple',
    language: 'en',
    partOfSpeech: 'Noun (plural) / Verb',
    translationEquivalent: 'krusningar / små vågor / vågrörelser',
    synonyms: ['wavelets', 'oscillations', 'undulations'],
    meaning:
      'A series of small waves or undulations on the surface of water, or a gradually spreading effect or high-frequency oscillation.',
    usageContext:
      'Used literally for water surfaces, figuratively in economics and society ("ripple effect"), and in neuroscience ("sharp-wave ripples", brief high-frequency electrical oscillations in the hippocampus during sleep).',
    registerProfile: {
      everyday: 85,
      formal: 80,
      specialized: 80,
      domainLabel: 'General English, Fluid Dynamics & Neuroscience',
    },
    examples: [
      'Throwing a pebble into the still pond sent gentle ripples across the water.',
      'Changes in interest rates often create ripples throughout the housing market.',
      'During deep sleep, hippocampal sharp-wave ripples replay memories to consolidate them.',
    ],
  },
  'sharp-wave': {
    lemma: 'sharp-wave',
    language: 'en',
    partOfSpeech: 'Noun / Compound Adjective (Neuroscience)',
    translationEquivalent: 'skarpvåg (högfrekvent hjärnvåg)',
    synonyms: ['hippocampal oscillation', 'neural synchronous burst'],
    meaning:
      'A large-amplitude, transient electrical depolarization event in the hippocampus that accompanies high-frequency ripple oscillations during slow-wave sleep and restful waking.',
    usageContext:
      'Used in neuroscience, electrophysiology (EEG/LFP recordings), and memory research when describing how the hippocampus replays and transfers memories to the neocortex.',
    registerProfile: {
      everyday: 10,
      formal: 50,
      specialized: 98,
      domainLabel: 'Neuroscience & Electrophysiology',
    },
    examples: [
      'Electrodes in the CA1 region recorded frequent sharp-wave events during deep sleep.',
      'Sharp-wave ripples coordinate communication between the hippocampus and the prefrontal cortex.',
      'Disrupting sharp-wave activity after training impairs long-term spatial memory consolidation.',
    ],
  },
  'proton-motive': {
    lemma: 'proton-motive',
    language: 'en',
    partOfSpeech: 'Compound Adjective (Bioenergetics)',
    translationEquivalent: 'protondrivande (elektrokemisk drivkraft)',
    synonyms: ['electrochemical proton gradient', 'chemiosmotic driving'],
    meaning:
      'Relating to the electrochemical potential difference of protons (H+ ions) across a biological membrane that provides the energy to drive ATP synthesis.',
    usageContext:
      'Used in biochemistry, cellular physiology, and microbiology when explaining Peter Mitchell’s chemiosmotic theory of oxidative phosphorylation and photosynthesis.',
    registerProfile: {
      everyday: 5,
      formal: 45,
      specialized: 98,
      domainLabel: 'Biochemistry & Cellular Bioenergetics',
    },
    examples: [
      'The electron transport chain pumps hydrogen ions to build a strong proton-motive force.',
      'Both the pH gradient and the membrane voltage contribute to the total proton-motive potential.',
      'ATP synthase harnesses the proton-motive force to phosphorylate ADP into ATP.',
    ],
  },
  softmax: {
    lemma: 'softmax',
    language: 'en',
    partOfSpeech: 'Noun / Function (Mathematics & AI)',
    translationEquivalent: 'softmax-funktion (sannolikhetsnormalisering)',
    synonyms: ['normalized exponential function', 'Boltzmann distribution'],
    meaning:
      'A mathematical function that converts a vector of raw real numbers (logits) into a probability distribution where each value lies between 0 and 1 and all values sum to 1.',
    usageContext:
      'Used in probability theory, statistical mechanics, and machine learning (especially in classification output layers and inside attention mechanisms to compute attention weights).',
    registerProfile: {
      everyday: 10,
      formal: 55,
      specialized: 98,
      domainLabel: 'Mathematics, Statistics & Deep Learning',
    },
    examples: [
      'The final layer applies a softmax function to output the probability of each class.',
      'Dividing by a temperature parameter before softmax controls how sharp or uniform the probabilities are.',
      'In self-attention, softmax turns raw dot-product scores into normalized attention weights.',
    ],
  },
  adamw: {
    lemma: 'AdamW',
    language: 'en',
    partOfSpeech: 'Proper Noun (Optimization Algorithm)',
    translationEquivalent: 'AdamW-optimerare (med frikopplad viktdegradering)',
    synonyms: ['decoupled weight decay Adam', 'adaptive moment optimizer'],
    meaning:
      'A stochastic optimization algorithm for training deep neural networks that improves upon Adam by decoupling weight decay regularization from the adaptive gradient update step.',
    usageContext:
      'Used as the optimizer of choice when training Transformer models, large language models (LLMs), and vision networks in modern deep learning frameworks.',
    registerProfile: {
      everyday: 10,
      formal: 50,
      specialized: 98,
      domainLabel: 'Machine Learning & Numerical Optimization',
    },
    examples: [
      'We trained the Transformer model using the AdamW optimizer with a cosine learning rate schedule.',
      'Unlike standard Adam, AdamW applies weight decay directly to the parameters rather than through the gradient.',
      'Switching from SGD to AdamW significantly accelerated convergence on the language modeling benchmark.',
    ],
  },
  transformer: {
    lemma: 'transformer',
    language: 'en',
    partOfSpeech: 'Noun (Electrical Engineering & AI)',
    translationEquivalent: 'transformator / Transformer-modell',
    synonyms: ['voltage converter', 'self-attention architecture'],
    meaning:
      'In electrical engineering, a device that transfers electrical energy between circuits and changes voltage levels; in artificial intelligence, a deep learning architecture based on self-attention that processes sequences in parallel.',
    usageContext:
      'Used in everyday and electrical contexts ("power transformer") as well as across modern artificial intelligence, natural language processing, and computer vision.',
    registerProfile: {
      everyday: 75,
      formal: 85,
      specialized: 98,
      domainLabel: 'Electrical Engineering & Artificial Intelligence',
    },
    examples: [
      'A step-down transformer reduces high-voltage electricity to a safe level for household appliances.',
      'The Transformer architecture replaced recurrent networks by processing entire sentences in parallel.',
      'Modern translation and speech systems rely on multi-layer Transformer encoders and decoders.',
    ],
  },
  'multi-head': {
    lemma: 'multi-head',
    language: 'en',
    partOfSpeech: 'Compound Adjective (Deep Learning & Engineering)',
    translationEquivalent: 'flerhuvad / parallella projektionshuvuden',
    synonyms: ['parallel-subspace', 'multi-branch'],
    meaning:
      'Having or operating with multiple parallel processing units ("heads") simultaneously, allowing a system to attend to different types of relationships or features at once.',
    usageContext:
      'Used in mechanical engineering (multi-head machines) and in deep learning ("Multi-Head Attention"), where queries, keys, and values are projected into several subspaces in parallel.',
    registerProfile: {
      everyday: 20,
      formal: 60,
      specialized: 95,
      domainLabel: 'Deep Learning & Systems Engineering',
    },
    examples: [
      'Multi-head attention lets one head track grammatical structure while another tracks semantic meaning.',
      'Outputs from all parallel heads are concatenated and projected in a multi-head layer.',
      'The factory installed a multi-head embroidery machine to process eight garments simultaneously.',
    ],
  },

  // === SVENSKA ORD (Förklaras helt på svenska) ===
  hemoglobin: {
    lemma: 'hemoglobin',
    language: 'sv',
    partOfSpeech: 'Substantiv (Biokemi & Medicin)',
    translationEquivalent: 'hemoglobin',
    synonyms: ['blodfärgämne', 'Hb', 'syrebindande protein'],
    meaning:
      'Ett järninnehållande protein som finns i de röda blodkropparna och som ger blodet dess röda färg samt har till uppgift att binda och transportera syrgas i kroppen.',
    usageContext:
      'Används inom sjukvård (t.ex. vid blodprov, "Hb-värde"), medicin, biologi och idrottsfysiologi när man talar om blodets syreupptagningsförmåga eller blodbrist (anemi).',
    registerProfile: {
      everyday: 65,
      formal: 85,
      specialized: 100,
      domainLabel: 'Medicin, Biologi & Sjukvård',
    },
    examples: [
      'Vid hälsokontrollen tog sköterskan ett blodprov i fingret för att mäta mitt hemoglobin.',
      'Järnbrist i kosten kan leda till att kroppen bildar för lite hemoglobin, vilket gör att man känner sig trött.',
      'Varje molekyl av hemoglobin kan binda upp till fyra syremolekyler i lungornas kapillärer.',
    ],
  },
  hemoglobinets: {
    lemma: 'hemoglobin',
    language: 'sv',
    partOfSpeech: 'Substantiv (bestämd form genitiv)',
    translationEquivalent: 'of the hemoglobin',
    synonyms: ['blodfärgämnets', 'Hb-proteinets'],
    meaning:
      'Genitivform av hemoglobin: det järninnehållande proteinet i röda blodkroppar som transporterar syrgas från lungorna till kroppens vävnader.',
    usageContext:
      'Används i medicinska, biologiska och vardagliga vårdsammanhang när man beskriver en egenskap hos hemoglobinet, såsom dess struktur, nivå eller förmåga att binda syre.',
    registerProfile: {
      everyday: 60,
      formal: 85,
      specialized: 100,
      domainLabel: 'Medicin, Fysiologi & Sjukvård',
    },
    examples: [
      'Läkaren förklarade att järntabletterna hjälper till att återställa hemoglobinets normala nivå i blodet.',
      'Kolmonoxid är farligt eftersom det blockerar hemoglobinets platser för syrgas.',
      'Förändringar i blodets pH-värde påverkar direkt hemoglobinets förmåga att lämna ifrån sig syre.',
    ],
  },
  allosteriska: {
    lemma: 'allosterisk',
    language: 'sv',
    partOfSpeech: 'Adjektiv (Biokemi)',
    translationEquivalent: 'allosteric',
    synonyms: ['formreglerande', 'indirekt reglerad'],
    meaning:
      'Som avser hur ett proteins eller enzyms aktivitet och form förändras när en molekyl binder till en annan plats på proteinet än själva den aktiva ytan.',
    usageContext:
      'Används inom biokemi, farmakologi och cellbiologi för att beskriva hur enzymer, receptorer och transportproteiner slås på eller av genom formförändringar.',
    registerProfile: {
      everyday: 5,
      formal: 35,
      specialized: 100,
      domainLabel: 'Biokemi, Farmakologi & Molekylärbiologi',
    },
    examples: [
      'Många moderna läkemedel fungerar som allosteriska hämmare som finjusterar enzymer i kroppen.',
      'Genom allosterisk reglering kan cellen snabbt bromsa ett enzym så fort tillräckligt med energimolekyler har bildats.',
      'Den allosteriska samverkan mellan proteinets fyra delar gör att syreupptaget i lungorna går mycket snabbt.',
    ],
  },
  reglering: {
    lemma: 'reglering',
    language: 'sv',
    partOfSpeech: 'Substantiv',
    translationEquivalent: 'regulation / control',
    synonyms: ['styrning', 'justering', 'kontroll', 'anpassning'],
    meaning:
      'Handling eller mekanism som styr, justerar eller håller en process, en temperatur, en hastighet eller en verksamhet inom önskade gränser.',
    usageContext:
      'Mycket vanligt i både vardagsspråk (värmereglering i ett hus), samhälle och juridik (reglering av finansmarknaden) samt inom teknik och biologi (kroppens reglering av blodsocker och blodtryck).',
    registerProfile: {
      everyday: 80,
      formal: 95,
      specialized: 90,
      domainLabel: 'Allmänspråk, Teknik, Juridik & Biologi',
    },
    examples: [
      'Elementets termostat sköter en automatisk reglering av temperaturen i vardagsrummet.',
      'Regeringen föreslog en skärpt reglering av utsläpp från tunga transporter.',
      'Hormonet insulin spelar en huvudroll i kroppens reglering av blodsockernivån efter en måltid.',
    ],
  },
  transporterar: {
    lemma: 'transportera',
    language: 'sv',
    partOfSpeech: 'Verb (presens)',
    translationEquivalent: 'transports / carries / conveys',
    synonyms: ['frakta', 'forsla', 'föra över', 'förflytta'],
    meaning:
      'Att föra, frakta eller flytta människor, varor, ämnen eller signaler från en plats till en annan.',
    usageContext:
      'Används brett i vardagligt tal (kollektivtrafik, varutransporter), inom industri och logistik, samt i naturvetenskap för att beskriva hur blod, ledningar eller celler förflyttar ämnen.',
    registerProfile: {
      everyday: 95,
      formal: 95,
      specialized: 85,
      domainLabel: 'Vardagsspråk, Logistik & Naturvetenskap',
    },
    examples: [
      'Godståget transporterar timmer och stål från norra Sverige till hamnen i Göteborg.',
      'Färjan transporterar hundratals pendlare och bilar över sundet varje morgon.',
      'De röda blodkropparna transporterar syre från lungorna ut till kroppens alla organ.',
    ],
  },
  erytrocyterna: {
    lemma: 'erytrocyt',
    language: 'sv',
    partOfSpeech: 'Substantiv (plural bestämd form)',
    translationEquivalent: 'the erythrocytes (red blood cells)',
    synonyms: ['röda blodkroppar', 'blodceller'],
    meaning:
      'Den medicinska facktermen för röda blodkroppar – de skivformade celler i blodet som saknar cellkärna och har till huvuduppgift att frakta syre och koldioxid.',
    usageContext:
      'Används främst inom sjukvård, laboratoriemedicin (på provsvar, förkortat "Erc") och biologi där man vill skilja röda blodkroppar från vita blodkroppar (leukocyter) och blodplättar (trombocyter).',
    registerProfile: {
      everyday: 20,
      formal: 60,
      specialized: 100,
      domainLabel: 'Medicin, Hematologi & Biologi',
    },
    examples: [
      'På laboratoriets provsvar kallas de röda blodkropparna för erytrocyter.',
      'Erytrocyterna bildas i benmärgen och har en livslängd på ungefär 120 dagar i blodomloppet.',
      'Tack vare sin mjuka och böjliga form kan erytrocyterna pressa sig igenom kroppens allra tunnaste blodkärl.',
    ],
  },
  alveoler: {
    lemma: 'alveol',
    language: 'sv',
    partOfSpeech: 'Substantiv (plural)',
    translationEquivalent: 'alveoli (air sacs)',
    synonyms: ['lungblåsor', 'luftsäckar'],
    meaning:
      'Små, tunnväggiga blåsor längst ut i luftrörens förgreningar i lungorna (lungblåsor) där syret i inandningsluften passerar över till blodet.',
    usageContext:
      'Används inom anatomi, medicin och biologi vid beskrivning av andningssystemet och lungsjukdomar (t.ex. lunginflammation eller emfysem). Kan i tandvård även avse tandhålan i käkbenet.',
    registerProfile: {
      everyday: 30,
      formal: 65,
      specialized: 98,
      domainLabel: 'Anatomi, Lungmedicin & Biologi',
    },
    examples: [
      'Människans lungor innehåller omkring 300 miljoner mikroskopiska alveoler som ger en enorm yta för gasutbyte.',
      'Vid djupa andetag fylls lungornas alveoler med frisk, syrerik luft.',
      'Väggen i en alveol är så tunn att syrgas och koldioxid enkelt kan diffundera rakt igenom den.',
    ],
  },
  vävnader: {
    lemma: 'vävnad',
    language: 'sv',
    partOfSpeech: 'Substantiv (plural)',
    translationEquivalent: 'tissues / fabrics',
    synonyms: ['kroppsvävnad', 'cellförband', 'textilväv'],
    meaning:
      'En samling likartade celler som tillsammans bygger upp kroppens organ och delar (t.ex. muskelvävnad, nervvävnad och bindväv). I äldre eller tekniskt språk även ett vävt tyg.',
    usageContext:
      'Mycket vanligt i vardagligt tal om hälsa och kropp ("mjukdelar och vävnader"), inom medicin och biologi, samt inom textilindustri för vävda material.',
    registerProfile: {
      everyday: 75,
      formal: 90,
      specialized: 95,
      domainLabel: 'Allmänspråk, Medicin, Biologi & Textil',
    },
    examples: [
      'Vid en stukning kan det uppstå en svullnad i de omgivande vävnaderna runt fotleden.',
      'Kirurgen tog ett litet prov för att undersöka vävnaden i mikroskop.',
      'Regelbunden fysisk träning ökar blodflödet och syretillförseln till kroppens vävnader.',
    ],
  },
  reversibelt: {
    lemma: 'reversibel',
    language: 'sv',
    partOfSpeech: 'Adjektiv / Adverb',
    translationEquivalent: 'reversible / reversibly',
    synonyms: ['omvändbar', 'återkallelig', 'som kan gå tillbaka'],
    meaning:
      'Som kan vändas tillbaka eller återgå till sitt ursprungliga tillstånd utan bestående förändring; motsatsen till irreversibel (permanent).',
    usageContext:
      'Används inom medicin (en reversibel skada eller biverkning som kan läka ut), kemi och fysik (en reaktion som kan gå åt båda hållen) samt i juridik och teknik.',
    registerProfile: {
      everyday: 45,
      formal: 85,
      specialized: 95,
      domainLabel: 'Medicin, Kemi, Fysik & Formellt språk',
    },
    examples: [
      'Läkaren gav det lugnande beskedet att hörselnedsättningen var helt reversibel och skulle gå över.',
      'Smältning av is till vatten är en reversibel process eftersom vattnet kan frysas till is igen.',
      'Syret binder reversibelt till järnjonen så att det lätt kan släppas av igen när blodet når musklerna.',
    ],
  },
  kooperativitet: {
    lemma: 'kooperativitet',
    language: 'sv',
    partOfSpeech: 'Substantiv',
    translationEquivalent: 'cooperativity',
    synonyms: ['samverkan', 'ömsesidig förstärkning', 'samarbetsförmåga'],
    meaning:
      'Förmåga till samverkan där flera delar hjälps åt så att ett första steg gör de följande stegen lättare eller mer sannolika.',
    usageContext:
      'Används inom samhällsvetenskap och ekonomi (kooperativt samarbete) samt inom kemi och biokemi när flera bindningsplatser på en molekyl påverkar varandra positivt eller negativt.',
    registerProfile: {
      everyday: 25,
      formal: 70,
      specialized: 95,
      domainLabel: 'Biokemi, Systemteori & Samhällsvetenskap',
    },
    examples: [
      'Projektets framgång byggde på hög kooperativitet mellan de olika forskargrupperna.',
      'Positiv kooperativitet innebär att när en första del aktiveras så underlättas aktiveringen av resten.',
      'Tack vare kooperativitet kan transportproteinet både fylla på syre effektivt och tömma det snabbt vid behov.',
    ],
  },
  affinitet: {
    lemma: 'affinitet',
    language: 'sv',
    partOfSpeech: 'Substantiv',
    translationEquivalent: 'affinity',
    synonyms: ['dragningskraft', 'bindningsstyrka', 'släktskap', 'böjelse'],
    meaning:
      'Dragningskraft, samhörighet eller benägenhet att förenas. Inom kemi och medicin avser det hur starkt två ämnen (t.ex. ett läkemedel och en receptor) binder till varandra.',
    usageContext:
      'Används dels i bildat allmänspråk om personligt tycke ("ha en affinitet för musik eller konst"), dels inom kemi, biologi och läkemedelsutveckling om bindningsstyrka mellan molekyler.',
    registerProfile: {
      everyday: 35,
      formal: 80,
      specialized: 98,
      domainLabel: 'Kemi, Farmakologi & Bildat skriftspråk',
    },
    examples: [
      'Redan som ung visade hon en stark affinitet för språk och litteratur.',
      'När man utvecklar nya läkemedel söker man molekyler med hög affinitet för precis rätt målprotein.',
      'Kolmonoxid har mycket högre affinitet för blodets hemoglobin än vad vanlig syrgas har.',
    ],
  },
  förskjuter: {
    lemma: 'förskjuta',
    language: 'sv',
    partOfSpeech: 'Verb (presens)',
    translationEquivalent: 'shifts / displaces / postpones',
    synonyms: ['flytta i sidled', 'rubba', 'ändra läge på', 'senarelägga'],
    meaning:
      'Att flytta något ur sitt ursprungliga läge (i rummet, på en skala eller i tiden) så att det hamnar längre åt ett visst håll.',
    usageContext:
      'Används mycket ofta i vardagsspråk (förskjuta arbetstiden, en matta som förskjuts), i ekonomi och politik (förskjuta maktbalansen), samt inom matematik och naturvetenskap (förskjuta en kurva eller jämvikt).',
    registerProfile: {
      everyday: 85,
      formal: 95,
      specialized: 90,
      domainLabel: 'Allmänspråk, Samhälle, Matematik & Fysik',
    },
    examples: [
      'Vägarbetet gör att bussbolaget tillfälligt förskjuter avgångstiderna med tio minuter.',
      'Digitaliseringen förskjuter fokus från pappersarkiv till molnbaserade tjänster.',
      'Ökad temperatur i muskeln förskjuter syrekurvan åt höger så att mer syre frigörs.',
    ],
  },
  frisätts: {
    lemma: 'frisätta',
    language: 'sv',
    partOfSpeech: 'Verb (passiv form, presens)',
    translationEquivalent: 'is released / is liberated',
    synonyms: ['frigörs', 'släpps lös', 'utsöndras', 'avges'],
    meaning:
      'Att något som varit bundet, lagrat eller instängt släpps fritt och blir tillgängligt.',
    usageContext:
      'Används inom biologi och medicin (hormoner eller energi som frisätts i kroppen), kemi och miljövetenskap (värme eller gaser som frisätts), samt på arbetsmarknaden (frisätta resurser eller kapital).',
    registerProfile: {
      everyday: 65,
      formal: 90,
      specialized: 95,
      domainLabel: 'Allmänspråk, Medicin, Kemi & Ekonomi',
    },
    examples: [
      'Vid fysisk träning frisätts endorfiner i hjärnan som ger en känsla av välbefinnande.',
      'När ved förbränns i kaminen frisätts lagrad kemisk energi i form av värme och ljus.',
      'Genom automatiseringen frisätts värdefull arbetstid till mer kvalificerade uppgifter.',
    ],
  },
  frisättningen: {
    lemma: 'frisättning',
    language: 'sv',
    partOfSpeech: 'Substantiv (bestämd form)',
    translationEquivalent: 'the release / liberation',
    synonyms: ['frigörandet', 'utsöndringen', 'avgivandet'],
    meaning:
      'Processen när ett ämne, en gas, ett hormon eller energi släpps loss från där det har varit bundet eller lagrat.',
    usageContext:
      'Vanligt inom medicin, fysiologi, farmakologi (t.ex. depåtabletter med långsam frisättning av läkemedel) och miljö- eller energiteknik.',
    registerProfile: {
      everyday: 55,
      formal: 85,
      specialized: 95,
      domainLabel: 'Medicin, Farmakologi & Naturvetenskap',
    },
    examples: [
      'Koffein dämpar trötthet och stimulerar frisättningen av adrenalin i kroppen.',
      'Läkemedlet är utformat som en kapsel som ger en jämn frisättning under hela dygnet.',
      'Anpassning till hög höjd ökar frisättningen av syre från blodet till muskulaturen.',
    ],
  },
  hypoxi: {
    lemma: 'hypoxi',
    language: 'sv',
    partOfSpeech: 'Substantiv (Medicin & Fysiologi)',
    translationEquivalent: 'hypoxia (oxygen deficiency)',
    synonyms: ['syrebrist i vävnad', 'lågt syretryck'],
    meaning:
      'Tillstånd där kroppens vävnader och organ får för lite syre för att upprätthålla sin normala funktion.',
    usageContext:
      'Används inom akutmedicin, flygfysiologi, höghöjdsträning och marinbiologi (syrebrist vid havsbottnar).',
    registerProfile: {
      everyday: 25,
      formal: 70,
      specialized: 100,
      domainLabel: 'Medicin, Flyg-/Höghöjdsfysiologi & Ekologi',
    },
    examples: [
      'Bergsklättrare på över 5 000 meters höjd utsätts för hypoxi på grund av den tunna luften.',
      'Vid misstanke om hypoxi kontrollerar vårdpersonalen genast syremättnaden med en pulsoximeter på fingret.',
      'Övergödning i Östersjön kan orsaka hypoxi i bottenvattnet under sensommaren.',
    ],
  },
  perifera: {
    lemma: 'perifer',
    language: 'sv',
    partOfSpeech: 'Adjektiv (plural / bestämd form)',
    translationEquivalent: 'peripheral / outlying',
    synonyms: ['ytterliggande', 'avlägsna', 'sekundära', 'i ytterkanten'],
    meaning:
      'Som ligger i ytterkanten eller långt från centrum; bildligt även något som är mindre centralt eller av underordnad betydelse.',
    usageContext:
      'Används i allmänspråk och debatt ("en perifer fråga", "perifera stadsdelar"), inom medicin ("perifera blodkärl" och "perifera nervsystemet" i armar och ben) samt inom datorteknik (perifera enheter som mus och skrivare).',
    registerProfile: {
      everyday: 65,
      formal: 90,
      specialized: 90,
      domainLabel: 'Allmänspråk, Samhälle, Medicin & IT',
    },
    examples: [
      'Under mötet fastnade diskussionen tyvärr i perifera detaljer istället för huvudfrågan.',
      'När man fryser drar de perifera blodkärlen i fingrar och tår ihop sig för att spara värme åt hjärtat.',
      'Nybörjaren fick först spela en ganska perifer roll i teateruppsättningen.',
    ],
  },
  plasticitet: {
    lemma: 'plasticitet',
    language: 'sv',
    partOfSpeech: 'Substantiv',
    translationEquivalent: 'plasticity / adaptability',
    synonyms: ['formbarhet', 'anpassningsförmåga', 'föränderlighet'],
    meaning:
      'Egenskapen att vara formbar och kunna omformas eller anpassa sin struktur varaktigt efter yttre påverkan eller användning.',
    usageContext:
      'Används inom materialteknik och konst (leras eller metallers formbarhet), biologi och framför allt inom neurovetenskap och psykologi (hjärnans plasticitet – förmågan att bilda nya nervbanor genom hela livet).',
    registerProfile: {
      everyday: 45,
      formal: 85,
      specialized: 95,
      domainLabel: 'Psykologi, Neurovetenskap & Materialteknik',
    },
    examples: [
      'Tack vare hjärnans plasticitet kan man lära sig ett nytt språk eller instrument även i vuxen ålder.',
      'Efter en stroke utnyttjar rehabiliteringen nervsystemets plasticitet för att träna upp rörelseförmågan.',
      'Våt lera har hög plasticitet och behåller den form som krukmakaren ger den.',
    ],
  },
  konsolidering: {
    lemma: 'konsolidering',
    language: 'sv',
    partOfSpeech: 'Substantiv',
    translationEquivalent: 'consolidation / strengthening',
    synonyms: ['befästande', 'stabilisering', 'sammanslagning', 'förstärkning'],
    meaning:
      'Process där något görs fastare, mer stabilt och hållbart, eller där flera mindre delar slås samman till en starkare helhet.',
    usageContext:
      'Används inom ekonomi och näringsliv (konsolidering av en bransch eller budget), politik, geologi samt inom minnespsykologi (minneskonsolidering – när nya intryck befästs till hållbara långtidsminnen under sömn).',
    registerProfile: {
      everyday: 40,
      formal: 90,
      specialized: 92,
      domainLabel: 'Ekonomi, Minnespsykologi & Förvaltning',
    },
    examples: [
      'Efter flera år av snabb tillväxt gick företaget in i en fas av ekonomisk konsolidering.',
      'God nattsömn är avgörande för hjärnans konsolidering av det man har studerat under dagen.',
      'Branschen genomgår en konsolidering där mindre butikskedjor går samman för att sänka sina kostnader.',
    ],
  },
  depolariseras: {
    lemma: 'depolarisera',
    language: 'sv',
    partOfSpeech: 'Verb (passiv form, presens)',
    translationEquivalent: 'is depolarized',
    synonyms: ['urladdas elektriskt', 'minskar i spänningsskillnad'],
    meaning:
      'Att den elektriska spänningsskillnaden (polariseringen) över ett cellmembran eller i ett batteri minskar eller jämnas ut, så att insidan blir mindre negativ i förhållande till utsidan.',
    usageContext:
      'Används inom neurofysiologi, kardiologi (EKG och hjärtats elektriska retledning) samt elektrokemi när nerv- eller muskelceller aktiveras och skickar en elektrisk impuls.',
    registerProfile: {
      everyday: 10,
      formal: 45,
      specialized: 100,
      domainLabel: 'Neurofysiologi, Kardiologi & Elektrokemi',
    },
    examples: [
      'När en nervcell stimuleras öppnas natriumkanaler så att cellmembranet snabbt depolariseras.',
      'På ett EKG representerar QRS-komplexet det ögonblick då hjärtats kamrar depolariseras och drar ihop sig.',
      'Om cellen depolariseras över sitt tröskelvärde utlöses en nervimpuls längs nervtråden.',
    ],
  },
  katalyserar: {
    lemma: 'katalysera',
    language: 'sv',
    partOfSpeech: 'Verb (presens)',
    translationEquivalent: 'catalyzes / accelerates',
    synonyms: ['påskynda', 'driva på', 'sätta igång'],
    meaning:
      'Att kraftigt påskynda en kemisk reaktion utan att själv förbrukas i processen; i överförd betydelse att sätta fart på en förändring eller utveckling.',
    usageContext:
      'Används dels i kemi, biokemi och industri (enzymer och katalysatorer i bilar), dels i allmänt och journalistiskt språk om händelser som skyndar på en samhällsförändring.',
    registerProfile: {
      everyday: 50,
      formal: 85,
      specialized: 98,
      domainLabel: 'Kemi, Biologi & Samhällsdebatt',
    },
    examples: [
      'Enzymer i saliven katalyserar nedbrytningen av stärkelse redan när vi tuggar maten.',
      'Den nya järnvägsförbindelsen väntas katalysera nyföretagande och bostadsbyggande i hela regionen.',
      'Platina används ofta i industrin eftersom metallen effektivt katalyserar reningen av avgaser.',
    ],
  },
  obstruktiv: {
    lemma: 'obstruktiv',
    language: 'sv',
    partOfSpeech: 'Adjektiv',
    translationEquivalent: 'obstructive',
    synonyms: ['förträngande', 'hindrande', 'blockerande'],
    meaning:
      'Som skapar ett hinder, en förträngning eller en blockering för ett flöde eller ett arbete.',
    usageContext:
      'Används dels inom medicin (t.ex. obstruktiv lungsjukdom som astma/KOL där luftrören är trånga, eller obstruktiv sömnapné), dels i juridiskt och formellt språk ("obstruktivt beteende" som förhalar ett beslut).',
    registerProfile: {
      everyday: 35,
      formal: 80,
      specialized: 95,
      domainLabel: 'Medicin, Juridik & Formellt språk',
    },
    examples: [
      'Vid astma uppstår en obstruktiv förträngning i luftrören som gör det tungt att andas ut.',
      'Ordföranden kritiserade motparten för att föra en obstruktiv taktik som fördröjde förhandlingarna.',
      'Snarkning kan ibland bero på obstruktiv sömnapné där luftvägen tillfälligt täpps till under sömnen.',
    ],
  },
  restriktiv: {
    lemma: 'restriktiv',
    language: 'sv',
    partOfSpeech: 'Adjektiv',
    translationEquivalent: 'restrictive',
    synonyms: ['begränsande', 'återhållsam', 'stram'],
    meaning:
      'Som begränsar, stramar åt eller håller tillbaka; präglad av försiktighet och stränga regler.',
    usageContext:
      'Mycket vanligt i allmänspråk, politik och ekonomi ("vara restriktiv med antibiotika", "restriktiv budget"), samt inom lungmedicin där det beskriver minskad lungvolym och nedsatt tänjbarhet i lungorna.',
    registerProfile: {
      everyday: 75,
      formal: 95,
      specialized: 90,
      domainLabel: 'Allmänspråk, Politik, Ekonomi & Medicin',
    },
    examples: [
      'Svensk sjukvård är restriktiv med att skriva ut antibiotika för att motverka resistenta bakterier.',
      'Banken har blivit mer restriktiv med att bevilja nya lån under lågkonjunkturen.',
      'Vid restriktiv lungpåverkan har lungvävnaden blivit stelare så att den totala lungvolymen minskar.',
    ],
  },
  parallellt: {
    lemma: 'parallell',
    language: 'sv',
    partOfSpeech: 'Adjektiv / Adverb',
    translationEquivalent: 'in parallel / simultaneously',
    synonyms: ['samtidigt', 'jämsides', 'sida vid sida'],
    meaning:
      'Som löper jämsides med samma avstånd överallt utan att korsa varandra; i överförd betydelse att flera processer eller aktiviteter sker samtidigt.',
    usageContext:
      'Används dagligen i vardagsspråk och arbetsliv ("arbeta parallellt med två projekt"), inom geometri (parallella linjer), ellära (parallellkoppling) och datavetenskap (parallell beräkning).',
    registerProfile: {
      everyday: 95,
      formal: 95,
      specialized: 90,
      domainLabel: 'Vardagsspråk, Arbetsliv, Matematik & Datavetenskap',
    },
    examples: [
      'Hon läste en kvällskurs i ekonomi parallellt med sitt heltidsjobb som ingenjör.',
      'Järnvägen och motorvägen går helt parallellt genom dalgången i flera mil.',
      'Moderna grafikprocessorer kan utföra tusentals matematiska beräkningar parallellt.',
    ],
  },
  syrebindning: {
    lemma: 'syrebindning',
    language: 'sv',
    partOfSpeech: 'Substantiv (Biokemi & Fysiologi)',
    translationEquivalent: 'oxygen binding',
    synonyms: ['syreupptag', 'syrgasbindning', 'oxygenation'],
    meaning:
      'Den kemiska och fysiologiska process där syrgasmolekyler (O₂) binder reversibelt till en syrebärare, såsom järnjonen i hemoglobinets hemgrupper eller myoglobin.',
    usageContext:
      'Används inom biokemi, andningsfysiologi och medicin när man beskriver hur syre tas upp i lungorna och påverkas av pH, temperatur, koldioxid och 2,3-BPG.',
    registerProfile: {
      everyday: 15,
      formal: 65,
      specialized: 100,
      domainLabel: 'Biokemi, Andningsfysiologi & Medicin',
    },
    examples: [
      'Hemoglobinets syrebindning är reversibel så att syret lätt kan släppas av i arbetande muskler.',
      'Positiv kooperativitet innebär att den första syremolekylen underlättar fortsatt syrebindning.',
      'Ett sänkt pH i vävnaden försvagar proteinets syrebindning och ökar syreavlämningen.',
    ],
  },
  vävnadshypoxi: {
    lemma: 'vävnadshypoxi',
    language: 'sv',
    partOfSpeech: 'Substantiv (Medicin & Fysiologi)',
    translationEquivalent: 'tissue hypoxia',
    synonyms: ['lokal syrebrist', 'vävnadsischemi', 'syreunderskott'],
    meaning:
      'Tillstånd där kroppens vävnader eller organ får otillräcklig syretillförsel för att upprätthålla normal aerob energiomsättning.',
    usageContext:
      'Används inom akut- och intensivvård, patofysiologi samt idrottsfysiologi när syreleveransen till cellerna inte räcker till för deras metabola behov.',
    registerProfile: {
      everyday: 10,
      formal: 55,
      specialized: 100,
      domainLabel: 'Medicin, Patofysiologi & Akutsjukvård',
    },
    examples: [
      'Nedsatt blodcirkulation eller svår blodbrist kan snabbt orsaka lokal vävnadshypoxi.',
      'Vid vävnadshypoxi ställer cellerna om till anaerob glykolys, vilket ökar bildningen av laktat.',
      'Bohreffekten motverkar vävnadshypoxi genom att frigöra mer syre där koldioxidhalten är hög.',
    ],
  },
  bohreffekten: {
    lemma: 'Bohreffekten',
    language: 'sv',
    partOfSpeech: 'Substantiv (bestämd form, Fysiologi)',
    translationEquivalent: 'the Bohr effect',
    synonyms: ['pH-beroende syrefrisättning', 'högerförskjutning av syrekurvan'],
    meaning:
      'Fysiologiskt fenomen upptäckt av Christian Bohr 1904 som innebär att sänkt pH (ökad surhet) och förhöjt koldioxidtryck minskar hemoglobinets affinitet för syre.',
    usageContext:
      'Används inom respirationsfysiologi, biokemi och klinisk medicin för att förklara varför syre frisätts extra effektivt i metabolt aktiva och arbetande vävnader.',
    registerProfile: {
      everyday: 10,
      formal: 60,
      specialized: 100,
      domainLabel: 'Andningsfysiologi & Biokemi',
    },
    examples: [
      'Tack vare Bohreffekten avger blodet mer syrgas till muskler som producerar mjölksyra och koldioxid.',
      'Bohreffekten syns som en högerförskjutning av syredissociationskurvan när pH sjunker från 7,40 till 7,20.',
      'I lungkapillärerna verkar Bohreffekten åt motsatt håll och underlättar syreupptaget när koldioxid vädras ut.',
    ],
  },
  syretransport: {
    lemma: 'syretransport',
    language: 'sv',
    partOfSpeech: 'Substantiv (Fysiologi & Medicin)',
    translationEquivalent: 'oxygen transport',
    synonyms: ['syrgastransport', 'syreleverans'],
    meaning:
      'Transporten av syrgas från inandningsluften i lungornas alveoler via blodomloppet och hemoglobinet ut till kroppens celler.',
    usageContext:
      'Används inom fysiologi, kardiologi, lungmedicin och träningslära för att beskriva samspelet mellan andning, hjärtminutvolym och blodets syrebärande förmåga.',
    registerProfile: {
      everyday: 35,
      formal: 75,
      specialized: 95,
      domainLabel: 'Fysiologi, Medicin & Idrottsvetenskap',
    },
    examples: [
      'Röda blodkroppar ansvarar för nästan all syretransport från lungorna till kroppens vävnader.',
      'Konditionsträning förbättrar kroppens maximala syretransport genom ökad hjärtminutvolym.',
      'Störningar i hemoglobinets struktur kan försämra blodets syretransport avsevärt.',
    ],
  },
};

const COMMON_ENGLISH_WORDS = new Set([
  'the',
  'and',
  'of',
  'to',
  'in',
  'is',
  'are',
  'was',
  'were',
  'be',
  'been',
  'being',
  'with',
  'for',
  'that',
  'this',
  'from',
  'by',
  'on',
  'at',
  'as',
  'into',
  'between',
  'through',
  'during',
  'before',
  'after',
  'above',
  'below',
  'under',
  'over',
  'again',
  'further',
  'then',
  'once',
  'here',
  'there',
  'when',
  'where',
  'why',
  'how',
  'all',
  'any',
  'both',
  'each',
  'few',
  'more',
  'most',
  'other',
  'some',
  'such',
  'no',
  'nor',
  'not',
  'only',
  'own',
  'same',
  'so',
  'than',
  'too',
  'very',
  'can',
  'will',
  'just',
  'should',
  'now',
  'tense',
  'relaxed',
  'attention',
  'self-attention',
  'scaled',
  'dot-product',
  'transformer',
  'tokens',
  'token',
  'query',
  'key',
  'value',
  'softmax',
  'skip',
  'connections',
  'connection',
  'layer',
  'normalization',
  'weight',
  'decay',
  'force',
  'ripples',
  'ripple',
  'slow-wave',
  'sharp-wave',
  'proton-motive',
  'multi-head',
  'oxygen',
  'tension',
  'positive',
  'cooperativity',
  'long-term',
  'potentiation',
  'memory',
  'learning',
  'network',
  'networks',
  'model',
  'models',
  'training',
  'input',
  'output',
  'sequence',
  'vector',
  'vectors',
  'matrix',
  'gradient',
  'gradients',
  'adamw',
  'have',
  'has',
  'had',
  'do',
  'does',
  'did',
  'would',
  'could',
  'may',
  'might',
  'must',
  'which',
  'who',
  'what',
  'their',
  'they',
  'them',
  'we',
  'our',
  'you',
  'your',
  'he',
  'she',
  'it',
  'its',
  'his',
  'her',
  'also',
  'these',
  'those',
  'every',
  'many',
  'much',
  'about',
  'across',
  'against',
  'among',
  'around',
  'because',
  'within',
  'without',
  'however',
  'therefore',
  'thus',
  'while',
  'whereas',
  'although',
  'since',
  'until',
  'upon',
  'whether',
  'used',
  'using',
  'based',
  'called',
  'known',
  'shown',
  'given',
  'found',
  'made',
]);

const COMMON_SWEDISH_WORDS = new Set([
  'och',
  'att',
  'det',
  'som',
  'på',
  'är',
  'av',
  'för',
  'med',
  'till',
  'den',
  'har',
  'inte',
  'om',
  'ett',
  'han',
  'men',
  'jag',
  'sig',
  'från',
  'vi',
  'så',
  'kan',
  'när',
  'år',
  'säger',
  'under',
  'också',
  'efter',
  'eller',
  'sin',
  'där',
  'vid',
  'mot',
  'ska',
  'skulle',
  'kommer',
  'får',
  'finns',
  'vara',
  'blir',
  'andra',
  'mycket',
  'än',
  'här',
  'då',
  'sedan',
  'över',
  'bara',
  'ut',
  'upp',
  'ner',
  'mellan',
  'genom',
  'utan',
  'inom',
  'enligt',
  'samt',
  'vilket',
  'detta',
  'denna',
  'dessa',
  'varje',
  'hela',
  'både',
  'flera',
  'olika',
  'samma',
  'hos',
]);

const COMMON_ITALIAN_WORDS = new Set([
  'il',
  'lo',
  'gli',
  'che',
  'di',
  'dei',
  'della',
  'degli',
  'delle',
  'dello',
  'nel',
  'nella',
  'nello',
  'nei',
  'nelle',
  'sul',
  'sulla',
  'sullo',
  'sui',
  'sulle',
  'dal',
  'dalla',
  'dai',
  'dagli',
  'dalle',
  'alla',
  'alle',
  'agli',
  'ai',
  'dell',
  'nell',
  'all',
  'sull',
  'dall',
  'quell',
  'non',
  'sono',
  'è',
  'anche',
  'questo',
  'questa',
  'questi',
  'queste',
  'quello',
  'quella',
  'essere',
  'stato',
  'stata',
  'stati',
  'state',
  'più',
  'tra',
  'fra',
  'dove',
  'quando',
  'mentre',
  'perché',
  'però',
  'quindi',
  'inoltre',
  'oppure',
  'secondo',
  'attraverso',
  'processo',
  'funzione',
  'studio',
  'analisi',
  'livello',
  'effetto',
  'tempo',
  'molto',
  'tutto',
  'tutti',
  'tutte',
  'ogni',
  'senza',
  'dopo',
  'prima',
  'sotto',
  'sopra',
  'verso',
  'fino',
  'può',
  'possono',
  'hanno',
  'fare',
  'fatto',
  'come',
  'nuovo',
  'nuova',
  'grande',
  'ricerca',
  'cellula',
  'cellule',
  'ossigeno',
  'tessuto',
  'tessuti',
  'pagina',
  'cui',
  'ciò',
  'ed',
  'ad',
  'col',
  'e',
  'per',
  'da',
  'su',
]);

const COMMON_SPANISH_WORDS = new Set([
  'el',
  'los',
  'las',
  'unos',
  'unas',
  'y',
  'que',
  'del',
  'al',
  'por',
  'para',
  'pero',
  'según',
  'también',
  'más',
  'menos',
  'entre',
  'hacia',
  'desde',
  'hasta',
  'sobre',
  'bajo',
  'donde',
  'cuando',
  'mientras',
  'porque',
  'aunque',
  'además',
  'entonces',
  'embargo',
  'mediante',
  'durante',
  'este',
  'esta',
  'estos',
  'estas',
  'ese',
  'esa',
  'esos',
  'esas',
  'ser',
  'estar',
  'está',
  'están',
  'fue',
  'fueron',
  'tiene',
  'tienen',
  'puede',
  'pueden',
  'hacer',
  'hecho',
  'hay',
  'sido',
  'su',
  'sus',
  'es',
  'son',
  'proceso',
  'función',
  'análisis',
  'nivel',
  'efecto',
  'estudio',
  'tiempo',
  'manera',
  'muy',
  'todo',
  'todos',
  'todas',
  'cada',
  'sin',
  'después',
  'antes',
  'nuevo',
  'nueva',
  'gran',
  'investigación',
  'célula',
  'células',
  'oxígeno',
  'tejido',
  'tejidos',
  'página',
]);

// Words excluded from hard overriding because they appear frequently across multiple languages
const AMBIGUOUS_SHORT_WORDS = new Set([
  'in',
  'no',
  'so',
  'a',
  'an',
  'on',
  'or',
  'i',
  'en',
  'de',
  'per',
  'ha',
  'la',
  'un',
  'una',
  'con',
  'o',
  'le',
  'se',
  'si',
  'ma',
  'man',
  'var',
  'nu',
]);

const SHARED_ROMANCE_WORDS = new Set(['la', 'un', 'una', 'con', 'o', 'le']);

/**
 * Avgör om ett klickat ord är svenskt ('sv'), engelskt ('en'), italienskt ('it') eller spanskt ('es').
 */
export function detectWordLanguage(
  rawWord: string,
  sentenceContext: string = '',
  forcedLang?: SupportedWordLang,
  docLangHint?: SupportedWordLang
): SupportedWordLang {
  if (
    forcedLang === 'sv' ||
    forcedLang === 'en' ||
    forcedLang === 'it' ||
    forcedLang === 'es'
  ) {
    return forcedLang;
  }

  const clean = rawWord
    .replace(/^[("""'«»¿¡([{]+|[.,!?;:"""'«»)\]}]+$/g, '')
    .trim()
    .toLowerCase();

  const fallbackDefault: SupportedWordLang = docLangHint || 'sv';
  if (!clean) return fallbackDefault;

  // Strip Italian apostrophe elision prefix (e.g. "l'ossigeno" -> "ossigeno", "dell'acqua" -> "acqua")
  const itElisionMatch = clean.match(
    /^(?:l|un|d|dell|nell|all|sull|dall|quell|c)['’](.+)$/i
  );
  const wordStem = itElisionMatch ? itElisionMatch[1] : clean;

  // 1. Språk-unika tecken på själva ordet (nästan 100 % entydiga)
  if (/[åäö]/i.test(clean)) {
    return 'sv';
  }
  if (/[ñ¿¡]/i.test(clean)) {
    return 'es';
  }
  if (/[àèìòù]/i.test(clean)) {
    return 'it';
  }
  if (/[áíóúü]/i.test(clean)) {
    return 'es';
  }

  // 2. Beräkna kontextpoäng över hela meningen först så entydiga meningar slår tvetydiga kortord
  const contextWords = String(sentenceContext || '')
    .toLowerCase()
    .split(/[^a-zåäöàèéìíîòóùúñáü]+/)
    .filter(Boolean);

  const scores: Record<SupportedWordLang, number> = {
    sv: 0,
    en: 0,
    it: 0,
    es: 0,
  };

  if (docLangHint) {
    scores[docLangHint] += 1.5;
  }

  // Count distinctive diacritics in the whole sentence too
  const ctxLower = String(sentenceContext || '').toLowerCase();
  if (/[åäö]/.test(ctxLower)) scores.sv += 3.0;
  if (/[àèìòù]/.test(ctxLower)) scores.it += 3.0;
  if (/[ñ¿¡]/.test(ctxLower)) scores.es += 3.5;
  if (/[áíóúü]/.test(ctxLower)) scores.es += 2.5;

  for (const cw of contextWords) {
    if (COMMON_SWEDISH_WORDS.has(cw)) scores.sv += 2.0;
    if (COMMON_ENGLISH_WORDS.has(cw) && !AMBIGUOUS_SHORT_WORDS.has(cw)) {
      scores.en += 2.0;
    }
    if (COMMON_ITALIAN_WORDS.has(cw)) scores.it += 2.0;
    if (COMMON_SPANISH_WORDS.has(cw)) scores.es += 2.0;

    if (cw === 'de') {
      scores.es += 1.2;
      scores.sv += 0.5;
    } else if (cw === 'en') {
      scores.es += 0.8;
      scores.sv += 0.8;
    } else if (cw === 'in') {
      scores.en += 0.6;
      scores.it += 0.6;
    } else if (cw === 'i') {
      scores.it += 0.6;
      scores.sv += 0.6;
    } else if (SHARED_ROMANCE_WORDS.has(cw)) {
      scores.it += 0.6;
      scores.es += 0.6;
    }
  }

  const maxCtxScore = Math.max(scores.sv, scores.en, scores.it, scores.es);

  // 3. Kurerade lexikonord (t.ex. engelska facktermer i svensk text som "tense" eller "self-attention")
  const curated = CURATED_LEXICON[wordStem] || CURATED_LEXICON[clean];
  if (curated) {
    // Undvik att internationella homografer (t.ex. "hemoglobin") tvingar svenska i ren engelsk mening
    const isSharedScientificCognate = clean === 'hemoglobin';
    if (!isSharedScientificCognate || scores.en < 4) {
      return curated.language;
    }
  }

  // 4. Lägg till starka ord-specifika ledtrådar (utan svaga kolliderande heuristiker som "qu" eller kortord)
  if (itElisionMatch) {
    scores.it += 4.5;
  }

  if (!AMBIGUOUS_SHORT_WORDS.has(wordStem)) {
    if (COMMON_ENGLISH_WORDS.has(wordStem)) scores.en += 4.5;
    if (COMMON_SWEDISH_WORDS.has(wordStem)) scores.sv += 4.5;
    if (COMMON_ITALIAN_WORDS.has(wordStem)) scores.it += 4.5;
    if (COMMON_SPANISH_WORDS.has(wordStem)) scores.es += 4.5;
  }

  // Starka ortografiska/morfologiska ändelser på själva ordet
  if (
    /(ering|eringen|eringar|ning|ningen|ningar|ling|lingen|lingar|arna|erna|orna|andet|endet|ande|ende|heten|het|elsen|else|mässigt|aktig|iskt|ernas|arnas|erades|erats)$/i.test(
      wordStem
    )
  ) {
    scores.sv += 5.0;
  } else if (
    /(ción|ciones|sión|siones|dad|dades|tad|tades|miento|mientos|iendo|ación|aciones|ías|ño|ña|ños|ñas)$/i.test(
      wordStem
    )
  ) {
    scores.es += 5.0;
  } else if (
    /(zione|zioni|aggio|aggi|ezza|ezze|ità|iamo|avano|evano|ivamo|ebbe|essero)$/i.test(
      wordStem
    ) ||
    /(gli[aeio]|gn[aeio]|zz)/i.test(wordStem)
  ) {
    scores.it += 4.5;
  } else if (/(ness|ship|ight|ough|th|wh)/i.test(wordStem)) {
    scores.en += 3.5;
  }

  if (/(ing|ed)$/i.test(wordStem) && maxCtxScore <= 2.5) {
    scores.en += 2.5;
  }
  if (/(ando|iendo|mente)$/i.test(wordStem)) {
    if (/iendo$/i.test(wordStem)) {
      scores.es += 3.5;
    } else {
      scores.it += 1.5;
      scores.es += 1.5;
    }
  }

  const ranked: { lang: SupportedWordLang; score: number }[] = [
    { lang: 'it', score: scores.it },
    { lang: 'es', score: scores.es },
    { lang: 'en', score: scores.en },
    { lang: 'sv', score: scores.sv },
  ];
  ranked.sort((a, b) => b.score - a.score);

  if (ranked[0].score > 0) {
    return ranked[0].lang;
  }

  return fallbackDefault;
}

/**
 * Enkel morfologisk lemmatisering för svenska, engelska, italienska och spanska ord.
 */
export function guessLemmaAndPos(
  cleanWord: string,
  lang: SupportedWordLang
): { lemma: string; partOfSpeech: string } {
  const lower = cleanWord.toLowerCase();
  if (CURATED_LEXICON[lower] && CURATED_LEXICON[lower].language === lang) {
    return {
      lemma: CURATED_LEXICON[lower].lemma,
      partOfSpeech: CURATED_LEXICON[lower].partOfSpeech,
    };
  }

  if (lang === 'en') {
    if (lower.endsWith('ies') && lower.length > 4) {
      return { lemma: cleanWord.slice(0, -3) + 'y', partOfSpeech: 'Noun (plural)' };
    }
    if (lower.endsWith('ing') && lower.length > 5) {
      return {
        lemma: cleanWord.slice(0, -3),
        partOfSpeech: 'Verb (participle) / Noun',
      };
    }
    if (lower.endsWith('ed') && lower.length > 4) {
      return {
        lemma: cleanWord.slice(0, -2),
        partOfSpeech: 'Verb (past) / Adjective',
      };
    }
    if (lower.endsWith('ly') && lower.length > 4) {
      return { lemma: cleanWord.slice(0, -2), partOfSpeech: 'Adverb' };
    }
    if (lower.endsWith('ous') && lower.length > 4) {
      return { lemma: cleanWord, partOfSpeech: 'Adjective' };
    }
    if (lower.endsWith('tion') || lower.endsWith('ment') || lower.endsWith('ness')) {
      return { lemma: cleanWord, partOfSpeech: 'Noun' };
    }
    if (
      lower.endsWith('s') &&
      !lower.endsWith('ss') &&
      !lower.endsWith('us') &&
      !lower.endsWith('is') &&
      !lower.endsWith('as') &&
      !lower.endsWith('os') &&
      lower.length > 4
    ) {
      return { lemma: cleanWord.slice(0, -1), partOfSpeech: 'Noun (plural) / Verb' };
    }
    return { lemma: cleanWord, partOfSpeech: 'Word / Concept' };
  }

  if (lang === 'it') {
    if (lower.endsWith('zioni') && lower.length > 6) {
      return {
        lemma: cleanWord.slice(0, -1) + 'e',
        partOfSpeech: 'Sostantivo (plurale)',
      };
    }
    if (/(zione|sione|mento|ezza|ità)$/i.test(lower) && lower.length > 5) {
      return { lemma: cleanWord, partOfSpeech: 'Sostantivo' };
    }
    if (lower.endsWith('mente') && lower.length > 6) {
      return { lemma: cleanWord.slice(0, -5), partOfSpeech: 'Avverbio' };
    }
    if (/(ando|endo)$/i.test(lower) && lower.length > 6) {
      const stem = cleanWord.slice(0, -4);
      return {
        lemma: stem + (lower.endsWith('ando') ? 'are' : 'ere'),
        partOfSpeech: 'Verbo (gerundio)',
      };
    }
    if (/(ato|ata|ati|ate|ito|ita|iti|ite)$/i.test(lower) && lower.length > 5) {
      return { lemma: cleanWord, partOfSpeech: 'Participio / Aggettivo' };
    }
    if (/(are|ere|ire)$/i.test(lower) && lower.length > 4) {
      return { lemma: cleanWord, partOfSpeech: 'Verbo (infinito)' };
    }
    if (/(iamo|avano|evano|ivamo|ano|ono)$/i.test(lower) && lower.length > 5) {
      return { lemma: cleanWord, partOfSpeech: 'Verbo' };
    }
    return { lemma: cleanWord, partOfSpeech: 'Sostantivo / Concetto' };
  }

  if (lang === 'es') {
    if (lower.endsWith('ciones') && lower.length > 6) {
      return {
        lemma: cleanWord.slice(0, -6) + 'ción',
        partOfSpeech: 'Sustantivo (plural)',
      };
    }
    if (lower.endsWith('siones') && lower.length > 6) {
      return {
        lemma: cleanWord.slice(0, -6) + 'sión',
        partOfSpeech: 'Sustantivo (plural)',
      };
    }
    if (/(ción|sión|miento|dad|tad)$/i.test(lower) && lower.length > 5) {
      return { lemma: cleanWord, partOfSpeech: 'Sustantivo' };
    }
    if (lower.endsWith('mente') && lower.length > 6) {
      return { lemma: cleanWord.slice(0, -5), partOfSpeech: 'Adverbio' };
    }
    if (lower.endsWith('ando') && lower.length > 6) {
      return {
        lemma: cleanWord.slice(0, -4) + 'ar',
        partOfSpeech: 'Verbo (gerundio)',
      };
    }
    if (lower.endsWith('iendo') && lower.length > 6) {
      return {
        lemma: cleanWord.slice(0, -5) + 'er',
        partOfSpeech: 'Verbo (gerundio)',
      };
    }
    if (/(ado|ada|ados|adas|ido|ida|idos|idas)$/i.test(lower) && lower.length > 5) {
      return { lemma: cleanWord, partOfSpeech: 'Participio / Adjetivo' };
    }
    if (/(ar|er|ir)$/i.test(lower) && lower.length > 4) {
      return { lemma: cleanWord, partOfSpeech: 'Verbo (infinitivo)' };
    }
    if (
      lower.endsWith('s') &&
      !lower.endsWith('ss') &&
      !lower.endsWith('is') &&
      !lower.endsWith('us') &&
      lower.length > 4
    ) {
      return {
        lemma: lower.endsWith('es') && /(dad|tad|or|al|ez)es$/i.test(lower)
          ? cleanWord.slice(0, -2)
          : cleanWord.slice(0, -1),
        partOfSpeech: 'Sustantivo (plural)',
      };
    }
    return { lemma: cleanWord, partOfSpeech: 'Sustantivo / Concepto' };
  }

  // Svenska böjningsmönster
  if (/(arnas|ernas|ornas)$/i.test(lower) && lower.length > 7) {
    return {
      lemma: cleanWord.slice(0, -5),
      partOfSpeech: 'Substantiv (bestämd form plural genitiv)',
    };
  }
  if (/(ningens|hetens|elsens)$/i.test(lower) && lower.length > 8) {
    return {
      lemma: cleanWord.slice(0, -3),
      partOfSpeech: 'Substantiv (bestämd form genitiv)',
    };
  }
  if (/(ens|ets)$/i.test(lower) && lower.length > 6) {
    return {
      lemma: cleanWord.slice(0, -3),
      partOfSpeech: 'Substantiv (bestämd form genitiv)',
    };
  }
  if (/(arna|erna|orna)$/i.test(lower) && lower.length > 6) {
    return {
      lemma: cleanWord.slice(0, -4),
      partOfSpeech: 'Substantiv (bestämd form plural)',
    };
  }
  if (/(ades|erades)$/i.test(lower) && lower.length > 6) {
    return {
      lemma: cleanWord.replace(/des$/i, ''),
      partOfSpeech: 'Verb (preteritum passiv)',
    };
  }
  if (/(ande|ende)$/i.test(lower) && lower.length > 6) {
    return {
      lemma: cleanWord,
      partOfSpeech: 'Presensparticip / Adjektiv',
    };
  }
  if (/(ningen|heten|elsen)$/i.test(lower) && lower.length > 6) {
    return {
      lemma: cleanWord.slice(0, -2),
      partOfSpeech: 'Substantiv (bestämd form)',
    };
  }
  if (/(ar|er)$/i.test(lower) && lower.length > 5) {
    return {
      lemma: cleanWord.slice(0, -1),
      partOfSpeech: 'Verb (presens) / Substantiv (plural)',
    };
  }
  if (/(en|et)$/i.test(lower) && lower.length > 5) {
    return {
      lemma: cleanWord.slice(0, -2),
      partOfSpeech: 'Substantiv (bestämd form)',
    };
  }
  return { lemma: cleanWord, partOfSpeech: 'Substantiv / Begrepp' };
}

/**
 * Returnerar en direkt (0 ms) verifierad förklaring ENDAST om ordet eller dess grundform
 * finns i det verifierade lexikonet på rätt språk.
 */
export function getVerifiedInstantExplanation(
  rawWord: string,
  sentenceContext: string = '',
  forcedLang?: SupportedWordLang
): RichWordExplanation | null {
  const cleanWord = rawWord
    .replace(/^[("""'«»¿¡([{]+|[.,!?;:"""'«»)\]}]+$/g, '')
    .trim();
  if (!cleanWord) return null;

  const lower = cleanWord.toLowerCase();
  const lang = detectWordLanguage(cleanWord, sentenceContext, forcedLang);

  const directEntry = CURATED_LEXICON[lower];
  if (directEntry && (!forcedLang || forcedLang === directEntry.language)) {
    return {
      word: cleanWord,
      ...directEntry,
    };
  }

  const { lemma } = guessLemmaAndPos(cleanWord, lang);
  const lemmaEntry = CURATED_LEXICON[lemma.toLowerCase()];
  if (lemmaEntry && (!forcedLang || forcedLang === lemmaEntry.language)) {
    return {
      word: cleanWord,
      ...lemmaEntry,
    };
  }

  return null;
}

/**
 * Distills a multi-sentence or verbose dictionary/encyclopedia definition
 * into a single punchy sentence without trailing boilerplate.
 */
export function condenseDefinitionToPunchy(
  rawMeaning: string,
  maxChars: number = 125
): string {
  const normalized = String(rawMeaning || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) return '';

  // Keep only the first sentence when multiple sentences are present
  const firstSentence = normalized
    .split(/(?<=[.!?])\s+(?=[A-ZÀ-ÖØ-Þ"“])/)
    .map((s) => s.trim())
    .find(Boolean) || normalized;

  if (firstSentence.length <= maxChars) {
    return /[.!?…]$/.test(firstSentence)
      ? firstSentence
      : `${firstSentence}.`;
  }

  // Prefer breaking cleanly at an earlier semicolon or relative clause
  const semiIdx = firstSentence.indexOf(';');
  if (semiIdx >= 22 && semiIdx <= maxChars) {
    return `${firstSentence.slice(0, semiIdx).trim()}.`;
  }

  const clauseMatch = firstSentence.match(
    /^(.{28,}?),\s+(?:which|who|that|where|often|especially|som|vilket|che|cui|dove|mentre|que|cual|donde|mientras)\b/i
  );
  if (clauseMatch && clauseMatch[1].length <= maxChars) {
    return `${clauseMatch[1].trim()}.`;
  }

  // Word-boundary trim with clean ellipsis
  const slice = firstSentence.slice(0, maxChars - 1);
  const lastSpace = slice.lastIndexOf(' ');
  const trimmed = (lastSpace > 30 ? slice.slice(0, lastSpace) : slice)
    .replace(/[,;:\-–—]+$/, '')
    .trim();
  return `${trimmed}…`;
}

/**
 * Bygger en omedelbar (synkron) men lexikalt korrekt basförklaring på rätt språk (sv, en, it, es)
 * innan serverns utökade ordboks-/AI-svar anländer.
 */
export function buildInstantRichWordExplanation(
  rawWord: string,
  sentenceContext: string = '',
  forcedLang?: SupportedWordLang
): RichWordExplanation {
  const verified = getVerifiedInstantExplanation(
    rawWord,
    sentenceContext,
    forcedLang
  );
  if (verified) return verified;

  const cleanWord = rawWord
    .replace(/^[("""'«»¿¡([{]+|[.,!?;:"""'«»)\]}]+$/g, '')
    .trim();
  const lang = detectWordLanguage(cleanWord, sentenceContext, forcedLang);
  const { lemma, partOfSpeech } = guessLemmaAndPos(cleanWord, lang);
  const contextSnippet = sentenceContext.trim();

  if (lang === 'en') {
    return {
      word: cleanWord || rawWord,
      lemma,
      language: 'en',
      partOfSpeech,
      translationEquivalent: lemma,
      synonyms: [],
      meaning: `English ${partOfSpeech.toLowerCase()} (base form: ${lemma}).`,
      usageContext:
        'Appears in academic, technical, and formal written English.',
      registerProfile: {
        everyday: 65,
        formal: 85,
        specialized: 80,
        domainLabel: 'Academic & General English',
      },
      examples: [
        contextSnippet
          ? `In your current text: "${contextSnippet.slice(0, 180)}${contextSnippet.length > 180 ? '…' : ''}"`
          : `In everyday speech, "${cleanWord || rawWord}" helps clarify the speaker's point.`,
        `In professional writing, "${lemma}" is used to describe a key process or relationship.`,
        `In academic literature, "${cleanWord || rawWord}" is used when analyzing specialized mechanisms.`,
      ],
    };
  }

  if (lang === 'it') {
    return {
      word: cleanWord || rawWord,
      lemma,
      language: 'it',
      partOfSpeech,
      translationEquivalent: lemma,
      synonyms: [],
      meaning: `Termine italiano — ${partOfSpeech.toLowerCase()} (forma base: ${lemma}).`,
      usageContext:
        'Utilizzato sia nella comunicazione quotidiana che in testi accademici, scientifici e formali in italiano.',
      registerProfile: {
        everyday: 65,
        formal: 85,
        specialized: 80,
        domainLabel: 'Lessico italiano & uso accademico',
      },
      examples: [
        contextSnippet
          ? `Nel testo attuale: "${contextSnippet.slice(0, 180)}${contextSnippet.length > 180 ? '…' : ''}"`
          : `Nel linguaggio quotidiano, "${lemma}" aiuta a chiarire il concetto espresso.`,
        `Nella scrittura formale e professionale, "${cleanWord || rawWord}" descrive un processo o una relazione chiave.`,
        `Nella letteratura scientifica, "${cleanWord || rawWord}" viene impiegato come termine specifico.`,
      ],
    };
  }

  if (lang === 'es') {
    return {
      word: cleanWord || rawWord,
      lemma,
      language: 'es',
      partOfSpeech,
      translationEquivalent: lemma,
      synonyms: [],
      meaning: `Término español — ${partOfSpeech.toLowerCase()} (lema: ${lemma}).`,
      usageContext:
        'Empleado tanto en el habla cotidiana como en textos académicos, técnicos y formales en español.',
      registerProfile: {
        everyday: 65,
        formal: 85,
        specialized: 80,
        domainLabel: 'Vocabulario español y uso académico',
      },
      examples: [
        contextSnippet
          ? `En el texto actual: "${contextSnippet.slice(0, 180)}${contextSnippet.length > 180 ? '…' : ''}"`
          : `En la comunicación cotidiana, "${lemma}" ayuda a precisar la idea principal.`,
        `En textos formales y profesionales, "${cleanWord || rawWord}" describe un proceso o relación clave.`,
        `En la literatura académica, "${cleanWord || rawWord}" se utiliza como concepto específico de estudio.`,
      ],
    };
  }

  return {
    word: cleanWord || rawWord,
    lemma,
    language: 'sv',
    partOfSpeech,
    translationEquivalent: lemma,
    synonyms: [],
    meaning: `Svenskt ${partOfSpeech.toLowerCase()} (grundform: ${lemma}).`,
    usageContext:
      'Används i såväl allmänt skriftspråk som i akademiska facktexter och kurslitteratur.',
    registerProfile: {
      everyday: 65,
      formal: 85,
      specialized: 80,
      domainLabel: 'Svenskt ordförråd & fackspråk',
    },
    examples: [
      contextSnippet
        ? `I din aktuella text: "${contextSnippet.slice(0, 180)}${contextSnippet.length > 180 ? '…' : ''}"`
        : `I vardagliga sammanhang används "${lemma}" för att tydliggöra vad som avses.`,
      `I rapporter och sakprosa förekommer "${cleanWord || rawWord}" för att beskriva ett skeende eller samband.`,
      `I vetenskaplig litteratur används "${cleanWord || rawWord}" som ett precist fackuttryck.`,
    ],
  };
}

