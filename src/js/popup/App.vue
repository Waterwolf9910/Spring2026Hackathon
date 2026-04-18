<script setup lang="ts">

</script>

<template>
    <header>
        <div class="flex">
            <nav>
                <RouterLink to="/">Download</RouterLink>
                <RouterLink to="/status">Status</RouterLink>
            </nav>
        </div>
    </header>
    <main>
        <RouterView />
    </main>
    <footer></footer>
</template>


<style lang="css" scoped>

</style>
