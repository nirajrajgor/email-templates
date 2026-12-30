import assert from "node:assert/strict";
import test from "node:test";

import { createHistory, describeStep } from "../src/email/history.js";

const setUp = () => {
  const page = { value: "original", time: 0 };
  const history = createHistory(
    () => ({ value: page.value }),
    () => page.time,
  );
  const change = (value, { wait = 5000, ...details } = {}) => {
    page.time += wait;
    page.value = value;
    history.record({ name: value, ...details });
  };
  const undo = () => {
    const step = history.undo();
    if (step) page.value = step.state.value;
    return step && page.value;
  };
  return { history, change, undo };
};

test("undo steps back through every change", () => {
  const { history, change, undo } = setUp();
  assert.equal(history.last(), null);
  change("one", { target: "4" });
  change("two");
  assert.equal(history.last().name, "two");
  assert.equal(undo(), "one");
  assert.equal(history.last().target, "4");
  change("three");
  assert.equal(undo(), "one");
  assert.equal(undo(), "original");
  assert.equal(undo(), null);
});

test("typing in one field without a pause is one step", () => {
  const { change, undo } = setUp();
  change("a", { key: "text" });
  change("ab", { key: "text", wait: 200 });
  change("abc", { key: "text", wait: 200 });
  change("abcd", { key: "text", wait: 3000 });
  change("abcde", { key: "color", wait: 200 });
  assert.equal(undo(), "abcd");
  assert.equal(undo(), "abc");
  assert.equal(undo(), "original");
});

test("two actions without a pause are two steps", () => {
  const { change, undo } = setUp();
  change("one");
  change("two", { wait: 0 });
  assert.equal(undo(), "one");
});

test("typing after an undo is a new step", () => {
  const { change, undo } = setUp();
  change("a", { key: "text" });
  assert.equal(undo(), "original");
  change("b", { key: "text", wait: 0 });
  assert.equal(undo(), "original");
});

test("typing something and deleting it again is no step", () => {
  const { history, change, undo } = setUp();
  change("one");
  change("onex", { key: "text" });
  change("one", { key: "text", wait: 100 });
  assert.equal(history.last().name, "one");
  assert.equal(undo(), "original");
});

test("a step is described as what happened", () => {
  const names = {
    "text color change": "Text color changed",
    "company name reset": "Company name reset",
    "move section": "Section moved",
    "duplicate row": "Row duplicated",
    "remove section": "Section removed",
    "reset all": "All changes taken back",
    "your brand": "Your brand added",
    "your brand reset": "Your brand taken out",
    "bring back row": "Row is back",
    "remove copy": "Copy removed",
  };
  Object.entries(names).forEach(([name, text]) => assert.equal(describeStep({ name }), text));
});
