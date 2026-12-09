// Vanilla demonstration program ONLY:
// Counts strictly positive numbers (> 0) in an array starting at RAM[100]
// of length R0, stores the count in R1, and terminates in a canonical infinite loop.

export const VANILLA_ASM_SAMPLE_CODE = `// Demo: Count strictly positive (> 0) integers in RAM[100..100+R0-1]
// Inputs:  R0 = array length (>= 0), RAM[100..] = signed 16-bit elements
// Output:  R1 = number of elements strictly greater than 0

@R1
M=0             // count = 0

@R0
D=M
@END
D;JLE           // if length <= 0, finish immediately

@rem
M=D             // remaining elements = R0

@100
D=A
@ptr
M=D             // ptr = 100

(LOOP)
@ptr
A=M
D=M             // D = *ptr
@NOT_POS
D;JLE           // skip if element <= 0

@R1
M=M+1           // count++

(NOT_POS)
@ptr
M=M+1           // ptr++
@rem
MD=M-1          // remaining--
@LOOP
D;JGT           // continue while remaining > 0

(END)
@END
0;JMP
`;

export const VANILLA_ASM_SAMPLE_HACKTEST = `NAME: Positive Count Demo
MAX_CYCLES: 10000

TEST Mixed positive, zero, and negative
IN: R0=5, RAM[100]=[-4, 0, 7, 12, -1]
EXPECT: R1=2

TEST All strictly positive
IN: R0=4, RAM[100]=[1, 42, 32767, 5]
EXPECT: R1=4

TEST None positive (zeros and negatives)
IN: R0=4, RAM[100]=[0, -1, -32768, 0]
EXPECT: R1=0

TEST Empty array
IN: R0=0
EXPECT: R1=0
`;

export const VANILLA_ASM_SAMPLE_TST = `// Standard CPU script demo for Positive Count
load PositiveCount.asm,
output-file PositiveCount.out,
compare-to PositiveCount.cmp,
output-list RAM[0]%D2.6.2 RAM[1]%D2.6.2;

set PC 0,
set RAM[0] 5,
set RAM[1] -1,
set RAM[100] -4,
set RAM[101] 0,
set RAM[102] 7,
set RAM[103] 12,
set RAM[104] -1;
repeat 120 {
  ticktock;
}
output;

set PC 0,
set RAM[0] 3,
set RAM[1] -1,
set RAM[100] 10,
set RAM[101] 20,
set RAM[102] 30;
repeat 120 {
  ticktock;
}
output;
`;

export const VANILLA_ASM_SAMPLE_CMP = `|  RAM[0]  |  RAM[1]  |
|       5  |       2  |
|       3  |       3  |
`;
