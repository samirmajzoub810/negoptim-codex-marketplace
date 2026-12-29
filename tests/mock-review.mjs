import fs from 'node:fs';
import assert from 'node:assert/strict';
globalThis.fetch=async (url,opts)=>{
    const body=JSON.parse(opts.body);
    assert.equal(url,'https://api.openai.com/v1/responses');
    assert.equal(body.model,'gpt-6.2-sol');
    assert.equal(body.reasoning.effort,'medium');
    assert.equal(body.store,false);
    assert.equal(body.text.format.strict,true);
    assert.deepEqual(body.tools,[]);
    assert.equal(body.text.format.schema.additionalProperties,false);
    assert.ok(body.input.includes('# THE STANDARD') && body.input.includes('# THE CODE'));
    fs.writeFileSync('received.json',JSON.stringify(body));
    return {ok:true,json:async()=>({status:'completed',model:body.model,usage:{input_tokens:100,output_tokens:10},
        output:[{type:'message',content:[{type:'output_text',text:process.env.MOCK_RESPONSE}]}]})};
};
