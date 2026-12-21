'use strict';
// Reads `by_need` as an assistant does: the command once with a place for the name, then each name
// with its moment. Returns every entry with its whole command.
module.exports = function later(list = []) {
  const out = []; let form = null;
  for (const line of list) {
    const shown = /^When .+ with its name: (.+ --(text|operation) <name>.*?), for example: (.+)$/.exec(line);
    if (shown) { form = shown[1]; out.example = [...(out.example || []), shown[3]]; continue; }
    const skills = /^Skills: (.+)$/.exec(line), moment = /^([a-z][a-z-]*): (.+)$/.exec(line);
    if (form && skills) for (const name of skills[1].split(', ')) out.push({name, when: 'another Skill', command: form.replace('<name>', name)});
    else if (form && moment) out.push({name: moment[1], when: moment[2], command: form.replace('<name>', moment[1])});
    else out.push({name: null, when: line.slice(0, line.lastIndexOf(': ')), command: line.slice(line.lastIndexOf(': ') + 2)});
  }
  return out;
};
