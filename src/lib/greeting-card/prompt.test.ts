import { describe, expect, it } from 'vitest';
import { cardPromptSettings, validateCardDescription, readCardPromptAnswer, prepareCardPrompt, requestedCardRatio, cardModelPromptLimit } from './prompt';

describe('Order 80 Create Card prompt rules (not authorized to run)', () => {
  it('defaults both configurable lengths to 3000, and preserves a 3000-character description', () => {
    expect(cardPromptSettings()).toEqual({ customerMax:3000, preparedMax:3000 });
    expect(() => validateCardDescription('x'.repeat(3000),3000)).not.toThrow();
    expect(() => validateCardDescription('x'.repeat(3001),3000)).toThrow('card_description_too_long');
  });
  it('uses independently configured limits', () => {
    expect(cardPromptSettings({customerMax:4200,preparedMax:2700})).toEqual({customerMax:4200,preparedMax:2700});
  });
  it('rejects overlong and incomplete prepared answers without truncation', () => {
    expect(readCardPromptAnswer(JSON.stringify({prompt:'a'.repeat(3000)}),3000)).toHaveLength(3000);
    expect(() => readCardPromptAnswer(JSON.stringify({prompt:'a'.repeat(3001)}),3000)).toThrow('card_prepared_prompt_too_long');
    expect(() => readCardPromptAnswer('{"prompt":"unfinished',3000)).toThrow('card_prompt_unusable');
  });
  it('preserves requested original-language lettering', () => {
    const prompt = 'A greeting card with the words "С днём рождения" above flowers.';
    expect(readCardPromptAnswer(JSON.stringify({prompt}),3000)).toBe(prompt);
  });
  it.each(['portrait format','вертикальная открытка','вертикальна листівка','format pionowy','Hochformat','format vertical'])('recognizes portrait in %s', description => {
    expect(requestedCardRatio(description)).toBe('2:3');
  });
  it.each(['landscape format','горизонтальная открытка','горизонтальна листівка','format poziomy','Querformat','format paysage'])('recognizes landscape in %s', description => {
    expect(requestedCardRatio(description)).toBe('3:2');
  });
  it('keeps an explicit supported ratio and refuses an unsupported one rather than forcing square', () => {
    expect(requestedCardRatio('Card in 16:9 format')).toBe('16:9');
    expect(requestedCardRatio('A birthday card')).toBe('1:1');
    expect(() => requestedCardRatio('format 7:2')).toThrow('card_format_unsupported');
  });
  it('reuses the stored prompt without another paid text call', async () => {
    let calls = 0;
    const result = await prepareCardPrompt('Открытка',{customerMax:3000,preparedMax:3000},{photoCount:2,detectedFaces:4,aspectRatio:'1:1',editorText:true},{recall:async () => 'A family card.',complete:async () => { calls++; return '{}'; }});
    expect(result).toBe('A family card.'); expect(calls).toBe(0);
  });
  it('sends separate photo and detector counts and keeps explicit people authoritative', async () => {
    let instruction = '', input = '';
    await prepareCardPrompt('Father, mother and daughter',{customerMax:3000,preparedMax:3000},{photoCount:2,detectedFaces:4,aspectRatio:'2:3',editorText:true},{complete:async (system,user) => {instruction=system;input=user;return JSON.stringify({prompt:'A portrait card with exactly a father, mother and daughter.'});}});
    expect(JSON.parse(input).referenceInformation).toEqual({uploadedPhotographs:2,automaticallyDetectedFaces:4,detectorCountIsNotRequestedPeople:true});
    expect(instruction).toContain('exactly three, not four');
  });
  it('fails closed when prompt preparation or its cache fails', async () => {
    const context = {photoCount:0,detectedFaces:0,aspectRatio:'1:1' as const,editorText:true};
    await expect(prepareCardPrompt('A card',cardPromptSettings(),context,{complete:async () => {throw new Error('unavailable');}})).rejects.toThrow('unavailable');
    await expect(prepareCardPrompt('A card',cardPromptSettings(),context,{complete:async () => JSON.stringify({prompt:'A card.'}),remember:async () => {throw new Error('not kept');}})).rejects.toThrow('not kept');
  });
  it('never invents a provider prompt maximum', () => { expect(cardModelPromptLimit(null)).toBeNull(); });
});
