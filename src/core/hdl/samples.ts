// Vanilla demonstration chip ONLY:
// Trivial synthetic wrapper around primitive Nand with 4 truth-table rows.

export const VANILLA_HDL_SAMPLE_CODE = `// Demo: Trivial wrapper around the primitive Nand gate
CHIP DemoGate {
    IN a, b;
    OUT out;
    PARTS:
    Nand(a=a, b=b, out=out);
}
`;

export const VANILLA_HDL_SAMPLE_HDLTEST = `NAME: DemoGate Truth Table
CHIP: DemoGate

STEP Row 0 (0, 0)
IN: a=0, b=0
EVAL
EXPECT: out=1

STEP Row 1 (0, 1)
IN: a=0, b=1
EVAL
EXPECT: out=1

STEP Row 2 (1, 0)
IN: a=1, b=0
EVAL
EXPECT: out=1

STEP Row 3 (1, 1)
IN: a=1, b=1
EVAL
EXPECT: out=0
`;

export const VANILLA_HDL_SAMPLE_TST = `// Standard hardware script demo for DemoGate
load DemoGate.hdl,
output-file DemoGate.out,
compare-to DemoGate.cmp,
output-list a%B3.1.3 b%B3.1.3 out%B3.1.3;

set a 0, set b 0, eval, output;
set a 0, set b 1, eval, output;
set a 1, set b 0, eval, output;
set a 1, set b 1, eval, output;
`;

export const VANILLA_HDL_SAMPLE_CMP = `|   a   |   b   |  out  |
|   0   |   0   |   1   |
|   0   |   1   |   1   |
|   1   |   0   |   1   |
|   1   |   1   |   0   |
`;
