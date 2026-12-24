/* Aide : sommaire complet, liens internes valides, pas de script ; fichier .chm présent et plus récent que ses pages */
'use strict';
const assert = require('assert');
const fs = require('fs'), path = require('path');
const { verifier } = require('../tools/build_aide');
const err = verifier();
assert.deepStrictEqual(err, [], err.join('\n'));
const chm = path.join(__dirname, '..', 'src', 'aide', 'APA_Comptage_aide.chm');
assert.ok(fs.existsSync(chm) && fs.readFileSync(chm).slice(0, 4).toString() === 'ITSF', 'fichier .chm présent (npm run aide)');
console.log('✓ aide : sommaire, liens et fichier .chm vérifiés');
