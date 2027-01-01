# Free "Create Your Own Card" editor

- Browser-only: customer photos, texts, the preview and the finished PNG never leave the tab — no upload, draft, order, hosted link or server rendering. The server is asked only to authorize a download/share (authorizeTemplateDelivery), and receives the template id and action, nothing else.
- One drawing routine (render.ts drawCard) serves the preview and the export, in card units (REF wide), so the file matches the screen at the template's own pixel size. Do not add a second renderer.
- Rules (unrestricted photo quantity, layer order, undo/redo) live in model.ts as pure functions with tests; browser photo preparation checks resource bytes before committing so failures preserve the composition.
- Fonts come only from CARD_FONTS (greeting-card font library, loaded in __root). Never add a font list or font upload here.
- Templates are their own records (catalog_editable_templates, service-only) stored through the shared site-media upload under system/other/site/templates/<id>/; they are never ready-made catalog cards. Unused files are recorded in catalog_template_retired_files and join the existing verified cleanup as template_file; its service-only switch stays off pending owner authorization.
