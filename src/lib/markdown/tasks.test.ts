import { describe, expect, it } from "vitest";
import { setTaskChecked } from "./tasks";

describe("setTaskChecked", () => {
  const md = "# List\n\n- [ ] milk\n- [x] eggs\n* [X] bread\n+ [ ] jam";

  it("ticks an open task on the given line", () => {
    expect(setTaskChecked(md, 3, true)).toBe("# List\n\n- [x] milk\n- [x] eggs\n* [X] bread\n+ [ ] jam");
  });

  it("unticks a done task, including an uppercase X", () => {
    expect(setTaskChecked(md, 4, false)).toBe("# List\n\n- [ ] milk\n- [ ] eggs\n* [X] bread\n+ [ ] jam");
    expect(setTaskChecked(md, 5, false)).toBe("# List\n\n- [ ] milk\n- [x] eggs\n* [ ] bread\n+ [ ] jam");
  });

  it("handles the last line without a trailing newline", () => {
    expect(setTaskChecked(md, 6, true)).toBe("# List\n\n- [ ] milk\n- [x] eggs\n* [X] bread\n+ [x] jam");
  });

  it("supports ordered, nested and quoted task items", () => {
    expect(setTaskChecked("1. [ ] one\n2) [ ] two", 2, true)).toBe("1. [ ] one\n2) [x] two");
    expect(setTaskChecked("- [ ] parent\n    - [ ] child", 2, true)).toBe("- [ ] parent\n    - [x] child");
    expect(setTaskChecked("> - [ ] quoted", 1, true)).toBe("> - [x] quoted");
    expect(setTaskChecked("> > 3. [x] deep", 1, false)).toBe("> > 3. [ ] deep");
  });

  it("preserves Windows line endings and the rest of the line", () => {
    const crlf = "- [ ] a [[Link]] `[ ]`\r\n- [ ] b\r\n";
    expect(setTaskChecked(crlf, 2, true)).toBe("- [ ] a [[Link]] `[ ]`\r\n- [x] b\r\n");
  });

  it("returns null for lines that are not task items or out of range", () => {
    expect(setTaskChecked(md, 1, true)).toBeNull();
    expect(setTaskChecked(md, 2, true)).toBeNull();
    expect(setTaskChecked(md, 99, true)).toBeNull();
    expect(setTaskChecked(md, 0, true)).toBeNull();
    expect(setTaskChecked(md, 1.5, true)).toBeNull();
    expect(setTaskChecked("text [ ] not a task", 1, true)).toBeNull();
    expect(setTaskChecked("-[ ] no space", 1, true)).toBeNull();
  });

  it("leaves an already matching state unchanged", () => {
    expect(setTaskChecked(md, 4, true)).toBe(md);
  });
});
