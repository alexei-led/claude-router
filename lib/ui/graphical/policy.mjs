// The Policy tab as a form for desktop, VS Code and mobile, drawn from the model in ui/model/policy.mjs: one card per
// group (Routing mode, Switching down, Switching up, Activities, Credits), each field its label, its Select and one
// muted help line; then Reset on its own row, the settings file in its own card, and the subagent line.

/**
 * @param {any} ui the graphical kit
 * @param {import('../model/policy.mjs').PolicyModel} model
 */
export function graphicalPolicy(ui, model) {
  const { Box } = ui;
  const control = (one) => [
    ui.select(one.control),
    one.changed ? ui.text(model.unsaved.glyph, { color: ui.color(model.unsaved.tone) }) : null,
    one.default ? ui.muted(ui.say(one.default), { tabular: true }) : null,
  ];
  const field = (one) => ui.field(one.label, control(one), { help: one.hint ? ui.say(one.hint) : one.help });
  const { file, consultant } = model;
  const consult = consultant?.fields;
  const consultantCard =
    consultant && consult
      ? ui.section(consultant.title, {}, [
          ui.field(
            consultant.title,
            [
              ui.choice({
                key: 'consultant-power',
                selected: consultant.selected,
                options: consultant.power.map((option) => ({ ...option, label: ui.say(option.label) })),
                onPick: consultant.setPower,
              }),
            ],
            { labelNote: consultant.badge, help: `${ui.say(consultant.help)} · ${consultant.saved}` },
          ),
          field(consult.when),
          ui.field(
            consult.model.label,
            [
              Box({
                flexDirection: 'row',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: 'sm',
                children: [...control(consult.model), ...control(consult.effort)].filter(Boolean),
              }),
            ],
            { help: consultant.pair ? ui.say(consultant.pair) : undefined },
          ),
          ui.field(consult.switchWhen.label, control(consult.switchWhen), { help: ui.say(consultant.switchHelp) }),
        ])
      : null;
  return [
    Box({
      flexDirection: 'column',
      gap: 'lg',
      children: [
        ...model.groups.map((group) =>
          ui.section(group.title, {}, [
            ...group.fields.map(field),
            ...group.warnings.map((warning) => ui.notice('warning', warning)),
            ...group.notes.map((note) => ui.muted(note, { wrap: 'wrap' })),
          ]),
        ),
        ...(consultantCard ? [consultantCard] : []),
        ...(model.reset
          ? [
              Box({
                flexDirection: 'row',
                children: [ui.Button({ key: 'reset-policy', label: model.reset.label, onPress: model.reset.press })],
              }),
            ]
          : []),
        ui.section(file.title, {}, [
          Box({
            flexDirection: 'row',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 'sm',
            children: [
              ui.muted(file.path, { wrap: 'wrap' }),
              file.copy
                ? ui.Button({ key: 'copy-path', label: ui.say(file.copy.label), onPress: file.copy.press })
                : null,
            ].filter(Boolean),
          }),
          ui.muted(ui.say(model.subagents), { size: 'footnote', wrap: 'wrap' }),
        ]),
      ],
    }),
  ];
}
