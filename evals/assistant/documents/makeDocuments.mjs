/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The documents the assistant evaluation's document cases point to (docs/proposals/assistantDocuments.md): an invented pump's datasheet and an
// invented installation guide for its suction lines, written here from nothing, so there is nothing to license. Run it again after changing
// them: node evals/assistant/documents/makeDocuments.mjs

import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { simplePdf } from '../../../tests/fixtures/simplePdf.mjs';

const here = import.meta.dirname;

const datasheet = simplePdf([
    ['P-101 CENTRIFUGAL PUMP', 'Datasheet, revision C', '', 'End-suction centrifugal pump for clean water at ambient temperature.', 'Casing: cast iron. Impeller: bronze, closed.'],
    ['OPERATING CONDITIONS', ['Quantity', 'Value', 'Unit'], ['Rated flow', '2.5', 'm³/h'], ['Rated head', '18', 'm'], ['Suction tank pressure', '1.2', 'bar'], ['Liquid temperature', '20', '°C'], ['NPSH required', '3.1', 'm']],
    ['MOTOR', ['Quantity', 'Value', 'Unit'], ['Rated power', '0.55', 'kW'], ['Speed', '2900', 'rpm'], ['Supply', '400', 'V']]
], { title: 'P-101 datasheet' });

const guide = simplePdf([
    ['SUCTION LINE INSTALLATION GUIDE', 'For pump P-101 and its suction header.', '', 'Read the whole guide before installing.'],
    ['GENERAL', 'Lay suction lines with a steady rise towards the pump.', 'Support every line within 0.5 m of each fitting.'],
    ['FLUSHING', 'Flush each line with clean water before first start.', 'Check the strainer after the first hour of running.'],
    ['LINE DATA', ['Line', 'Quantity', 'Value', 'Unit'], ['Line S-1', 'fluid inertance', '1.39E5', 'kg/m4'], ['Line S-2', 'fluid inertance', '9.76E6', 'kg/m4'], ['Line S-3', 'fluid inertance', '1.05E7', 'kg/m4']]
], { title: 'Suction line installation guide' });

await writeFile(join(here, 'pump-p101-datasheet.pdf'), datasheet);
await writeFile(join(here, 'suction-installation-guide.pdf'), guide);
