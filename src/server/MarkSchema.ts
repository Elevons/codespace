import { MarkShapes, MaxConcept, MaxLinks, MaxMarkId, MaxMarks, MaxMeans } from '../../public/data/marks.ts'

export const BlockArgument: Record<string, unknown> = {
    type: 'string', maxLength: 200,
    description: 'One declaration in the file, named as the notes of the architecture file name it, for example Name or Class.member. The map points at that block, and the step note explains it. An unknown block is listed in unknown.',
}

export const MarksArgument: Record<string, unknown> = {
    type: 'array', maxItems: MaxMarks,
    description: `Small 3D shapes that explain an idea on the map. Each mark is a shape that sits on a file, on a step, or on a data entry, and its means text is drawn beside it. Shapes: ${MarkShapes.join(', ')}. At most ${MaxMarks} marks.`,
    items: {
        type: 'object',
        properties: {
            id: { type: 'string', minLength: 1, maxLength: MaxMarkId, pattern: '^[A-Za-z0-9_-]+$', description: 'A short name for the mark, used by links. Each id appears once in the list.' },
            shape: { type: 'string', enum: [...MarkShapes], description: `The shape to draw: ${MarkShapes.join(', ')}.` },
            means: { type: 'string', minLength: 1, maxLength: MaxMeans, description: 'What the mark stands for. The map draws this text beside the mark.' },
            at: {
                type: 'object',
                description: 'Where the mark sits. Give exactly one of file, step, or datum.',
                properties: {
                    file: { type: 'string', description: 'The file path, relative to the repository root, that the mark sits on.' },
                    step: { type: 'integer', minimum: 0, description: 'The 0-based position of a file in the files list of a shown route.' },
                    datum: { type: 'string', description: 'The name of a data entry in the architecture file.' },
                },
                additionalProperties: false,
            },
            color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$', description: 'An optional color such as #ff8800. Without it the map chooses one.' },
        },
        required: ['id', 'shape', 'means', 'at'], additionalProperties: false,
    },
}

export const LinksArgument: Record<string, unknown> = {
    type: 'array', maxItems: MaxLinks,
    description: `Arrows between marks of the same list. The means text is drawn beside the arrow. At most ${MaxLinks} links.`,
    items: {
        type: 'object',
        properties: {
            from: { type: 'string', description: 'The id of the mark where the arrow starts.' },
            to: { type: 'string', description: 'The id of the mark where the arrow ends.' },
            means: { type: 'string', minLength: 1, maxLength: MaxMeans, description: 'What passes or happens along the arrow.' },
        },
        required: ['from', 'to', 'means'], additionalProperties: false,
    },
}

export const ConceptsArgument: Record<string, unknown> = {
    type: 'object',
    description: 'What each shape stands for in this explanation, one concept per shape, for example {"box": "a component", "sphere": "shared data", "torus": "a loop"}. Every mark of that shape then teaches the same concept, so choose one shape per concept and keep it the same from mark to mark. The map shows a key of the shapes and their concepts.',
    properties: Object.fromEntries(MarkShapes.map((shape) => [shape, { type: 'string', minLength: 1, maxLength: MaxConcept, description: `What the ${shape} stands for.` }])),
    additionalProperties: false,
}
