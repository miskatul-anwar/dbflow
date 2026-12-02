//! Natural-language workflow resolver: operation anchors, Unicode/OSA typo hygiene,
//! clause-level keyword/negation/option parser, and hybrid cosine-similarity scoring.

pub mod anchors;
pub mod input_prep;
pub mod lexical;
pub mod resolver;
pub mod service;
