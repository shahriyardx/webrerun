package kv

import "sort"

// Sequences is a sorted set of inclusive sequence ranges. Recording batches
// usually arrive in order, so a long session typically needs just one range.
type Sequences [][2]uint64

func (s Sequences) Contains(seq uint64) bool {
	i := sort.Search(len(s), func(i int) bool { return s[i][1] >= seq })
	return i < len(s) && s[i][0] <= seq
}

func (s Sequences) Latest() uint64 {
	if len(s) == 0 {
		return 0
	}
	return s[len(s)-1][1]
}

func (s Sequences) Add(seq uint64) Sequences {
	i := sort.Search(len(s), func(i int) bool { return s[i][1] >= seq })
	if i < len(s) && s[i][0] <= seq {
		return s
	}
	left := i > 0 && seq-s[i-1][1] == 1
	right := i < len(s) && s[i][0]-seq == 1
	switch {
	case left && right:
		s[i-1][1] = s[i][1]
		copy(s[i:], s[i+1:])
		return s[:len(s)-1]
	case left:
		s[i-1][1] = seq
	case right:
		s[i][0] = seq
	default:
		s = append(s, [2]uint64{})
		copy(s[i+1:], s[i:])
		s[i] = [2]uint64{seq, seq}
	}
	return s
}
