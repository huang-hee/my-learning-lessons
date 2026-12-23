import { describe, expect, it } from 'vitest';
import { findUnprefixedNames } from '../src/checks/go-grade-names.ts';

const names = (source: string) => findUnprefixedNames(source).map(({ name }) => name);

describe('findUnprefixedNames', () => {
  it('找出没有前缀的函数、类型、变量、常量，包括分组声明里的', () => {
    expect(
      names(`package notes

type fakeStore struct {
	inner int
}

const rounds = 3

var a, gradeB = 1, 2

const (
	workers = 8
	gradeLimit
)

func put(t *testing.T) {
	local := 1
}

func testing2() {}
`),
    ).toEqual(['fakeStore', 'rounds', 'a', 'workers', 'put', 'testing2']);
  });

  it('测试函数、带前缀的名字、方法和注释里的都不算', () => {
    expect(
      names(`package notes

/*
func commented() {}
*/

type gradeStore struct{}

func newGradeStore() *gradeStore { return nil }

func (s *gradeStore) Put() {}

const gradeText = \`
func text() {}
\`

func TestPut(t *testing.T) {}

func BenchmarkPut(b *testing.B) {}

func Test中文(t *testing.T) {}
`),
    ).toEqual([]);
  });

  it('外部测试包不会和练习重名', () => {
    expect(names('package notes_test\n\nfunc put() {}\n')).toEqual([]);
  });
});
